// -----------------------------------------------------------------------------
// Minimal BER (ASN.1 Basic Encoding Rules) codec, the wire format of SNMP.
//
// Only what an SNMP v1/v2c GET/SET needs: integers, octet strings, NULL,
// object identifiers, sequences and the SNMP application types. Written here
// instead of pulling an SNMP library: the SDK stays the only runtime
// dependency of the integration (see CLAUDE.md).
// -----------------------------------------------------------------------------

export const TAG = {
  INTEGER: 0x02,
  OCTET_STRING: 0x04,
  NULL: 0x05,
  OID: 0x06,
  SEQUENCE: 0x30,
  IP_ADDRESS: 0x40,
  COUNTER32: 0x41,
  GAUGE32: 0x42,
  TIMETICKS: 0x43,
  OPAQUE: 0x44,
  COUNTER64: 0x46,
  NO_SUCH_OBJECT: 0x80,
  NO_SUCH_INSTANCE: 0x81,
  END_OF_MIB_VIEW: 0x82,
  GET_REQUEST: 0xa0,
  GET_NEXT_REQUEST: 0xa1,
  RESPONSE: 0xa2,
  SET_REQUEST: 0xa3,
};

function encodeLength(length) {
  if (length < 0x80) {
    return Buffer.from([length]);
  }
  const bytes = [];
  let rest = length;
  while (rest > 0) {
    bytes.unshift(rest & 0xff);
    rest = Math.floor(rest / 256);
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

export function encodeTlv(tag, content) {
  return Buffer.concat([Buffer.from([tag]), encodeLength(content.length), content]);
}

export function encodeSequence(children, tag = TAG.SEQUENCE) {
  return encodeTlv(tag, Buffer.concat(children));
}

// Two's complement, shortest form (BER forbids redundant leading bytes).
export function encodeInteger(value, tag = TAG.INTEGER) {
  let rest = BigInt(value);
  const bytes = [];
  for (;;) {
    bytes.unshift(Number(rest & 0xffn));
    rest >>= 8n;
    const signBitSet = (bytes[0] & 0x80) !== 0;
    if ((rest === 0n && !signBitSet) || (rest === -1n && signBitSet)) {
      break;
    }
  }
  return encodeTlv(tag, Buffer.from(bytes));
}

export function encodeOctetString(value) {
  return encodeTlv(TAG.OCTET_STRING, Buffer.from(String(value), 'utf8'));
}

export function encodeNull() {
  return encodeTlv(TAG.NULL, Buffer.alloc(0));
}

export function parseOid(oid) {
  const arcs = String(oid).replace(/^\./, '').split('.').map(Number);
  if (arcs.length < 2 || arcs.some((arc) => !Number.isSafeInteger(arc) || arc < 0)) {
    throw new Error(`Invalid OID: ${oid}`);
  }
  return arcs;
}

export function encodeOid(oid) {
  const arcs = parseOid(oid);
  const bytes = [];
  // Base 128, most significant group first, high bit set on all but the last.
  const pushArc = (arc) => {
    const group = [arc % 128];
    let rest = Math.floor(arc / 128);
    while (rest > 0) {
      group.unshift((rest % 128) | 0x80);
      rest = Math.floor(rest / 128);
    }
    bytes.push(...group);
  };
  pushArc(arcs[0] * 40 + arcs[1]);
  arcs.slice(2).forEach(pushArc);
  return encodeTlv(TAG.OID, Buffer.from(bytes));
}

/**
 * Read one TLV at `offset`. Throws on a truncated or oversized length, so a
 * malformed datagram never reads out of bounds.
 */
export function decodeTlv(buffer, offset = 0) {
  if (offset + 2 > buffer.length) {
    throw new Error('Truncated BER element');
  }
  const tag = buffer[offset];
  let length = buffer[offset + 1];
  let position = offset + 2;
  if (length & 0x80) {
    const lengthBytes = length & 0x7f;
    if (lengthBytes === 0 || lengthBytes > 4 || position + lengthBytes > buffer.length) {
      throw new Error('Invalid BER length');
    }
    length = 0;
    for (let i = 0; i < lengthBytes; i += 1) {
      length = length * 256 + buffer[position];
      position += 1;
    }
  }
  const end = position + length;
  if (end > buffer.length) {
    throw new Error('Truncated BER element');
  }
  return { tag, content: buffer.subarray(position, end), end };
}

export function decodeChildren(content) {
  const children = [];
  let offset = 0;
  while (offset < content.length) {
    const child = decodeTlv(content, offset);
    children.push(child);
    offset = child.end;
  }
  return children;
}

export function decodeInteger(content, signed = true) {
  if (content.length === 0) {
    return 0;
  }
  let value = 0n;
  for (const byte of content) {
    value = (value << 8n) | BigInt(byte);
  }
  if (signed && content[0] & 0x80) {
    value -= 1n << BigInt(content.length * 8);
  }
  return Number(value);
}

export function decodeOid(content) {
  const arcs = [];
  let value = 0;
  for (const byte of content) {
    value = value * 128 + (byte & 0x7f);
    if (!(byte & 0x80)) {
      arcs.push(value);
      value = 0;
    }
  }
  if (arcs.length === 0) {
    throw new Error('Empty OID');
  }
  const first = arcs.shift();
  const head = first < 80 ? [Math.floor(first / 40), first % 40] : [2, first - 80];
  return [...head, ...arcs].join('.');
}

/**
 * Decode an SNMP varbind value into `{ type, value }`. The "no such" markers
 * of SNMP v2c decode with a null value, the caller treats them as absent.
 */
export function decodeValue({ tag, content }) {
  switch (tag) {
    case TAG.INTEGER:
      return { type: 'integer', value: decodeInteger(content) };
    case TAG.OCTET_STRING:
      return { type: 'string', value: content.toString('utf8') };
    case TAG.NULL:
      return { type: 'null', value: null };
    case TAG.OID:
      return { type: 'oid', value: decodeOid(content) };
    case TAG.IP_ADDRESS:
      return { type: 'ip', value: [...content].join('.') };
    case TAG.COUNTER32:
    case TAG.GAUGE32:
    case TAG.COUNTER64:
      return { type: 'unsigned', value: decodeInteger(content, false) };
    case TAG.TIMETICKS:
      return { type: 'timeticks', value: decodeInteger(content, false) };
    case TAG.NO_SUCH_OBJECT:
    case TAG.NO_SUCH_INSTANCE:
    case TAG.END_OF_MIB_VIEW:
      return { type: 'missing', value: null };
    default:
      return { type: 'unknown', value: null };
  }
}

/** Encode a typed value for a SET: `{ type: 'integer' | 'string' | 'oid', value }`. */
export function encodeValue({ type, value }) {
  switch (type) {
    case 'integer':
      return encodeInteger(value);
    case 'string':
      return encodeOctetString(value);
    case 'oid':
      return encodeOid(value);
    case 'null':
      return encodeNull();
    default:
      throw new Error(`Unsupported SNMP value type: ${type}`);
  }
}
