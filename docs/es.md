# Eaton UPS / CyberPower

Supervise sus sistemas de alimentación ininterrumpida (SAI) Eaton y CyberPower desde Gladys, en su red local: fuente de alimentación, carga de la batería, autonomía restante, carga, tensiones. Gladys sabe en pocos segundos que se ha cortado la luz, y sus escenas pueden reaccionar (avisar, apagar un servidor de forma limpia, apagar luces...).

Sin nube: la integración habla directamente con la tarjeta de red del SAI (SNMP) o con el servidor NUT al que está conectado el SAI (USB).

## Antes de empezar

Elija el caso de su SAI:

- **SAI con tarjeta de red** (tarjeta Eaton Network-M2, Network-M3, Gigabit o ConnectUPS; tarjeta CyberPower RMCARD205/305): active **SNMP v1 o v2c** en la interfaz web de la tarjeta y anote su dirección IP y su comunidad de lectura (a menudo `public`). SNMPv3 no es compatible. Otras marcas cuya tarjeta implementa la MIB estándar de SAI (RFC 1628) también funcionan.
- **SAI conectado por USB** (Eaton Ellipse, 5E, 5S, 5SC; CyberPower CP, VP, BR...): conéctelo a una máquina con un servidor **NUT** (Network UPS Tools): una Raspberry Pi, un NAS Synology (Panel de control → Hardware y energía → SAI → activar el servidor de red SAI y autorizar la IP de Gladys), un NAS QNAP, el complemento NUT de Home Assistant... El servidor escucha en el puerto 3493.

Dé a la tarjeta o al servidor NUT una **dirección IP fija** (reserva DHCP): un SAI que no indica su número de serie se identifica por su dirección.

## Instalación

1. En Gladys, abra **Integraciones** y luego la tienda de integraciones externas.
2. Busque **Eaton UPS / CyberPower** y haga clic en **Instalar**.
3. Espere a que el contenedor arranque: la integración aparece en la lista.

## Configuración

Abra la pestaña **Configuración** de la integración:

- **Protocolo**: `SNMP` para una tarjeta de red, `NUT` para un servidor NUT.
- **Direcciones**: la dirección IP (o el nombre) de cada tarjeta o servidor NUT, separadas por comas, por ejemplo `192.168.1.20, 192.168.1.21`. Añada el puerto tras dos puntos si no es el predeterminado (`192.168.1.20:1161`). En NUT, la dirección sola lee todos los SAI del servidor; `ups@192.168.1.5` lee solo el SAI llamado `ups`.
- **Versión SNMP** y **comunidad de lectura**: como estén configuradas en la tarjeta (v1 y `public` por defecto).
- **Comunidad de escritura** (SNMP, opcional) o **usuario y contraseña NUT** (opcional): solo para iniciar una prueba de batería o silenciar la alarma desde Gladys. En NUT, la cuenta debe estar declarada en `upsd.users` con `instcmds = ALL` (o los comandos necesarios).
- **Intervalo de actualización**: frecuencia de lectura de los SAI, 30 segundos por defecto (10 segundos como mínimo).

Guarde y haga clic en **Probar la conexión**: la integración enumera cada SAI leído y las direcciones que no responden.

## Dispositivos

Abra **Descubrimiento** en la integración: cada SAI aparece como un dispositivo (con el nombre de su modelo) que puede añadir a una habitación. Según lo que mida su SAI, el dispositivo tiene:

- **En batería** (1 durante un corte) y **Batería baja**;
- **Carga de la batería** (%) y **Autonomía** (minutos restantes);
- **Carga** (%) y **Potencia de salida** (W);
- **Tensión de entrada**, **Tensión de salida** y **Tensión de la batería** (V);
- **Temperatura de la batería** (°C);
- **Estado**, un texto corto (`Online`, `On battery, low battery`, `Online, replace battery`...).

La insignia de la tarjeta del dispositivo muestra **Local** mientras el SAI responde e **Inaccesible** cuando deja de responder.

## Escenas y paneles

**Disparadores de escena** (Escenas → Nueva escena → disparador), cada uno con un filtro opcional por SAI:

- **Corte de luz (SAI en batería)**: el SAI ha pasado de la red a la batería. Variables: nombre del SAI, carga de la batería, autonomía restante.
- **Vuelta de la corriente**: el SAI ha vuelto a la red. Variables: nombre del SAI, duración del corte (segundos), carga de la batería.
- **Batería del SAI baja**: el SAI se apagará pronto. Variables: nombre del SAI, carga de la batería, autonomía restante.
- **SAI inaccesible**: la tarjeta o el servidor NUT ya no responde (tras dos lecturas fallidas seguidas).

Un disparador se produce solo con el cambio, nunca al arrancar la integración durante un corte ya en curso. Ejemplo: _Corte de luz_ → enviar un mensaje «{{triggerEvent.data.ups_name}} está en batería, quedan {{triggerEvent.data.runtime_minutes}} min».

**Acciones de escena**:

- **Leer el SAI**: lo lee ahora y pasa a las siguientes acciones si es accesible, si está en batería, su carga, su autonomía y su estado.
- **Iniciar una prueba de batería**: autoprueba rápida de la batería. Salida: prueba iniciada (sí/no).
- **Silenciar la alarma del SAI**: silencia el pitido durante el evento en curso. Salida: alarma silenciada (sí/no).

Las dos últimas necesitan la comunidad de escritura (SNMP) o la cuenta NUT. Un comando que el SAI rechaza no detiene la escena: compruebe la salida en una condición.

**Widget de panel «Estado del SAI»**: carga de la batería, autonomía, carga y potencia en mosaicos en directo; alimentación, estado de la batería, conexión y tensión de entrada en una lista de estados; botones **Actualizar**, **Probar batería** (con confirmación) y **Silenciar alarma**. Elija el SAI en los ajustes del widget (por defecto, el primero).

## Solución de problemas

- **Una tarjeta SNMP no responde**: compruebe que SNMP v1/v2c está activado, la comunidad, y que la tarjeta acepta peticiones de la dirección IP de Gladys (algunas tarjetas filtran los gestores autorizados).
- **Un servidor NUT no responde**: compruebe que `upsd` escucha en la red (`LISTEN 0.0.0.0 3493` en `upsd.conf`) y no solo en `127.0.0.1`, y que el cortafuegos deja pasar el puerto 3493.
- **«El SAI rechazó el comando»**: la comunidad de escritura es incorrecta, la cuenta NUT no tiene el derecho `instcmds`, o el SAI no admite el comando.

## Ayuda

¿Una pregunta o un problema? Pregunte en el [foro de la comunidad Gladys](https://community.gladysassistant.com) o abra una issue en el [repositorio de GitHub](https://github.com/prohand/gladys-eaton-ups-cyberpower/issues).
