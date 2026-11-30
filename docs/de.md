# Eaton UPS / CyberPower

Überwachen Sie Ihre unterbrechungsfreien Stromversorgungen (USV) von Eaton und CyberPower in Gladys, im lokalen Netzwerk: Stromquelle, Batterieladung, Restlaufzeit, Last, Spannungen. Gladys erkennt einen Stromausfall innerhalb von Sekunden, und Ihre Szenen können reagieren (benachrichtigen, einen Server sauber herunterfahren, Lichter ausschalten...).

Keine Cloud: Die Integration spricht direkt mit der Netzwerkkarte der USV (SNMP) oder mit dem NUT-Server, an dem die USV hängt (USB).

## Bevor Sie beginnen

Wählen Sie den Fall, der zu Ihrer USV passt:

- **USV mit Netzwerkkarte** (Eaton-Karte Network-M2, Network-M3, Gigabit oder ConnectUPS; CyberPower-Karte RMCARD205/305): Aktivieren Sie **SNMP v1 oder v2c** in der Weboberfläche der Karte und notieren Sie IP-Adresse und Lese-Community (oft `public`). SNMPv3 wird nicht unterstützt. Andere Marken, deren Karte die Standard-USV-MIB (RFC 1628) bietet, funktionieren ebenfalls.
- **Per USB angeschlossene USV** (Eaton Ellipse, 5E, 5S, 5SC; CyberPower CP, VP, BR...): Schließen Sie sie an ein Gerät mit **NUT**-Server (Network UPS Tools) an: ein Raspberry Pi, ein Synology-NAS (Systemsteuerung → Hardware & Energie → USV → Netzwerk-USV-Server aktivieren und die IP von Gladys erlauben), ein QNAP-NAS, das NUT-Add-on von Home Assistant... Der Server lauscht auf Port 3493.

Geben Sie der Karte oder dem NUT-Server eine **feste IP-Adresse** (DHCP-Reservierung): Eine USV, die keine Seriennummer meldet, wird über ihre Adresse identifiziert.

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **Eaton UPS / CyberPower** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container startet: Die Integration erscheint in der Liste.

## Konfiguration

Öffnen Sie den Reiter **Konfiguration** der Integration:

- **Protokoll**: `SNMP` für eine Netzwerkkarte, `NUT` für einen NUT-Server.
- **Adressen**: die IP-Adresse (oder der Name) jeder Karte oder jedes NUT-Servers, durch Kommas getrennt, z. B. `192.168.1.20, 192.168.1.21`. Hängen Sie den Port nach einem Doppelpunkt an, wenn es nicht der Standardport ist (`192.168.1.20:1161`). Bei NUT liest die Adresse allein alle USV des Servers; `ups@192.168.1.5` liest nur die USV namens `ups`.
- **SNMP-Version** und **Lese-Community**: wie auf der Karte eingestellt (standardmäßig v1 und `public`).
- **Schreib-Community** (SNMP, optional) oder **NUT-Benutzer und -Passwort** (optional): nur nötig, um aus Gladys einen Batterietest zu starten oder den Alarm stummzuschalten. Bei NUT muss das Konto in `upsd.users` mit `instcmds = ALL` (oder den nötigen Befehlen) eingetragen sein.
- **Aktualisierungsintervall**: wie oft die USV gelesen werden, standardmäßig 30 Sekunden (mindestens 10 Sekunden).

Speichern Sie und klicken Sie dann auf **Verbindung testen**: Die Integration listet jede gelesene USV und die Adressen, die nicht antworten.

## Geräte

Öffnen Sie **Erkennung** in der Integration: Jede USV erscheint als Gerät (nach ihrem Modell benannt) und kann einem Raum hinzugefügt werden. Je nachdem, was Ihre USV misst, hat das Gerät:

- **Im Batteriebetrieb** (1 während eines Stromausfalls) und **Batterie schwach**;
- **Batterieladung** (%) und **Laufzeit** (verbleibende Minuten);
- **Last** (%) und **Ausgangsleistung** (W);
- **Eingangsspannung**, **Ausgangsspannung** und **Batteriespannung** (V);
- **Batterietemperatur** (°C);
- **Status**, ein kurzer Text (`Online`, `On battery, low battery`, `Online, replace battery`...).

Das Badge der Gerätekarte zeigt **Lokal**, solange die USV antwortet, und **Nicht erreichbar**, wenn sie nicht mehr antwortet.

## Szenen und Dashboards

**Szenen-Auslöser** (Szenen → Neue Szene → Auslöser), jeweils mit optionalem USV-Filter:

- **Stromausfall (USV im Batteriebetrieb)**: Die USV hat vom Netz auf Batterie umgeschaltet. Variablen: USV-Name, Batterieladung, Restlaufzeit.
- **Strom wieder da**: Die USV ist wieder am Netz. Variablen: USV-Name, Dauer des Ausfalls (Sekunden), Batterieladung.
- **USV-Batterie schwach**: Die USV schaltet sich bald ab. Variablen: USV-Name, Batterieladung, Restlaufzeit.
- **USV nicht erreichbar**: Die Karte oder der NUT-Server antwortet nicht mehr (nach zwei fehlgeschlagenen Abfragen in Folge).

Ein Auslöser feuert nur bei einer Änderung, nie beim Start der Integration während eines bereits laufenden Ausfalls. Beispiel: _Stromausfall_ → Nachricht senden „{{triggerEvent.data.ups_name}} läuft auf Batterie, noch {{triggerEvent.data.runtime_minutes}} min“.

**Szenen-Aktionen**:

- **USV lesen**: liest sie sofort und gibt den nächsten Aktionen weiter, ob sie erreichbar ist, ob sie auf Batterie läuft, ihre Ladung, Laufzeit und ihren Status.
- **USV-Batterietest starten**: kurzer Batterieselbsttest. Ausgabe: Test gestartet (ja/nein).
- **USV-Alarm stummschalten**: schaltet den Piepser während des laufenden Ereignisses stumm. Ausgabe: Alarm stumm (ja/nein).

Die letzten beiden benötigen die Schreib-Community (SNMP) oder das NUT-Konto. Ein von der USV abgelehnter Befehl stoppt die Szene nicht: Prüfen Sie die Ausgabe in einer Bedingung.

**Dashboard-Widget „USV-Status“**: Batterieladung, Laufzeit, Last und Leistung als Live-Kacheln; Stromquelle, Batteriezustand, Verbindung und Eingangsspannung als Statusliste; Schaltflächen **Aktualisieren**, **Batterietest** (mit Bestätigung) und **Alarm stumm**. Wählen Sie die USV in den Widget-Einstellungen (standardmäßig die erste).

## Fehlerbehebung

- **Eine SNMP-Karte antwortet nicht**: Prüfen Sie, ob SNMP v1/v2c aktiviert ist, die Community, und ob die Karte Anfragen von der IP-Adresse von Gladys annimmt (manche Karten filtern die erlaubten Manager).
- **Ein NUT-Server antwortet nicht**: Prüfen Sie, ob `upsd` im Netzwerk lauscht (`LISTEN 0.0.0.0 3493` in `upsd.conf`) und nicht nur auf `127.0.0.1`, und ob die Firewall Port 3493 durchlässt.
- **„Die USV hat den Befehl abgelehnt“**: Die Schreib-Community ist falsch, dem NUT-Konto fehlt das Recht `instcmds`, oder die USV kennt den Befehl nicht.

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Gladys-Community-Forum](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-eaton-ups-cyberpower/issues).
