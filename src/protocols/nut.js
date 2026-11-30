// -----------------------------------------------------------------------------
// Network UPS Tools (NUT) client: the plain-text protocol of `upsd`, TCP 3493.
//
// A UPS plugged in USB (Eaton Ellipse/5E/5S, CyberPower CP/VP/BR...) is read
// by a NUT server: a Raspberry Pi, a Synology/QNAP NAS, the "NUT" add-on of a
// server... Eaton IPM and CyberPower PowerPanel can also hand the UPS over to
// NUT. One connection per exchange: `upsd` closes idle sessions anyway.
//
// The socket factory is injectable: the tests play `upsd` in memory.
// -----------------------------------------------------------------------------

import net from 'node:net';

export class NutError extends Error {
  constructor(message, { code } = {}) {
    super(message);
    this.name = 'NutError';
    this.code = code;
  }
}

function tcpConnect({ host, port }) {
  return net.connect({ host, port });
}

// NUT quotes values and escapes `"` and `\` with a backslash.
function unquote(text) {
  return text.replace(/\\(.)/g, '$1');
}

function quote(text) {
  return `"${String(text).replace(/(["\\])/g, '\\$1')}"`;
}

// Refuse anything that could smuggle a second command into a line.
function assertToken(value, what) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9._@:-]+$/.test(value)) {
    throw new NutError(`Invalid ${what}`);
  }
}

const VAR_LINE = /^VAR (\S+) (\S+) "((?:[^"\\]|\\.)*)"$/;
const UPS_LINE = /^UPS (\S+) "((?:[^"\\]|\\.)*)"$/;

/**
 * Open a session, run `work(session)`, then log out and close the socket.
 */
async function withSession({ host, port, timeoutMs, connect }, work) {
  const socket = connect({ host, port });
  socket.setEncoding?.('utf8');
  let buffered = '';
  const lines = [];
  const waiters = [];
  let failure = null;

  const fail = (err) => {
    failure = failure ?? err;
    while (waiters.length > 0) {
      waiters.shift().reject(failure);
    }
  };
  socket.on('data', (chunk) => {
    buffered += chunk.toString();
    let newline = buffered.indexOf('\n');
    while (newline !== -1) {
      const line = buffered.slice(0, newline).replace(/\r$/, '');
      buffered = buffered.slice(newline + 1);
      if (waiters.length > 0) {
        waiters.shift().resolve(line);
      } else {
        lines.push(line);
      }
      newline = buffered.indexOf('\n');
    }
  });
  socket.on('error', (err) => fail(new NutError(`NUT server ${host}:${port}: ${err.message}`)));
  socket.on('close', () => fail(new NutError(`NUT server ${host}:${port} closed the connection`)));

  const timer = setTimeout(() => {
    fail(new NutError(`No answer from the NUT server ${host}:${port}`, { code: 'TIMEOUT' }));
    socket.destroy();
  }, timeoutMs);

  const readLine = () => {
    if (lines.length > 0) {
      return Promise.resolve(lines.shift());
    }
    if (failure) {
      return Promise.reject(failure);
    }
    return new Promise((resolve, reject) => waiters.push({ resolve, reject }));
  };
  const send = (line) => {
    socket.write(`${line}\n`);
  };
  const expectOk = async (line) => {
    send(line);
    const answer = await readLine();
    if (answer.startsWith('ERR ')) {
      const code = answer.slice(4).split(' ')[0];
      throw new NutError(`NUT server refused "${line.split(' ')[0]}": ${code}`, { code });
    }
    if (!answer.startsWith('OK')) {
      throw new NutError(`Unexpected NUT answer: ${answer}`);
    }
    return answer;
  };
  // `LIST ...` answers BEGIN LIST, the lines, then END LIST (or one ERR).
  const list = async (query) => {
    send(`LIST ${query}`);
    const first = await readLine();
    if (first.startsWith('ERR ')) {
      const code = first.slice(4).split(' ')[0];
      throw new NutError(`NUT server refused LIST ${query.split(' ')[0]}: ${code}`, { code });
    }
    if (first !== `BEGIN LIST ${query}`) {
      throw new NutError(`Unexpected NUT answer: ${first}`);
    }
    const items = [];
    for (;;) {
      const line = await readLine();
      if (line === `END LIST ${query}`) {
        return items;
      }
      items.push(line);
    }
  };

  try {
    return await work({ list, expectOk });
  } finally {
    clearTimeout(timer);
    if (!failure) {
      // Polite goodbye; the answer is not awaited.
      socket.end('LOGOUT\n');
    } else {
      socket.destroy();
    }
  }
}

/**
 * @param {object} options
 * @param {string} options.host
 * @param {number} [options.port=3493]
 * @param {string} [options.username] only needed for instant commands
 * @param {string} [options.password]
 * @param {number} [options.timeoutMs=5000]
 * @param {Function} [options.connect] socket factory ({ host, port }) => Duplex
 */
export function createNutClient({
  host,
  port = 3493,
  username = '',
  password = '',
  timeoutMs = 5000,
  connect = tcpConnect,
}) {
  const options = { host, port, timeoutMs, connect };

  /** The UPS served by this server: `[{ name, description }]`. */
  async function listUps() {
    return withSession(options, async ({ list }) =>
      (await list('UPS'))
        .map((line) => line.match(UPS_LINE))
        .filter(Boolean)
        .map(([, name, description]) => ({ name, description: unquote(description) })),
    );
  }

  /**
   * The variables of the given UPS (all of them when `names` is omitted),
   * read in ONE session: `{ upsName: { 'battery.charge': '100', ... } }`.
   */
  async function readUps(names) {
    return withSession(options, async ({ list }) => {
      const upsNames =
        names ?? (await list('UPS')).map((line) => line.match(UPS_LINE)?.[1]).filter(Boolean);
      const result = {};
      for (const name of upsNames) {
        assertToken(name, 'UPS name');
        const vars = {};
        for (const line of await list(`VAR ${name}`)) {
          const match = line.match(VAR_LINE);
          if (match) {
            vars[match[2]] = unquote(match[3]);
          }
        }
        result[name] = vars;
      }
      return result;
    });
  }

  /**
   * Run an instant command (`test.battery.start.quick`, `beeper.mute`...).
   * Needs a `upsd.users` account allowed to run it.
   */
  async function instantCommand(upsName, command) {
    assertToken(upsName, 'UPS name');
    assertToken(command, 'command');
    if (!username || !password) {
      throw new NutError('NUT username and password are required', { code: 'NO_CREDENTIALS' });
    }
    return withSession(options, async ({ expectOk }) => {
      await expectOk(`USERNAME ${quote(username)}`);
      await expectOk(`PASSWORD ${quote(password)}`);
      await expectOk(`INSTCMD ${upsName} ${command}`);
    });
  }

  return { listUps, readUps, instantCommand };
}
