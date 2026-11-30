# Eaton UPS / CyberPower

Surveillez vos onduleurs Eaton et CyberPower depuis Gladys, sur votre réseau local : source d'alimentation, charge de la batterie, autonomie restante, charge, tensions. Gladys sait en quelques secondes que le courant est coupé, et vos scènes peuvent réagir (prévenir, éteindre proprement un serveur, couper des lumières...).

Pas de cloud : l'intégration parle directement à la carte réseau de l'onduleur (SNMP) ou au serveur NUT auquel l'onduleur est branché (USB).

## Avant de commencer

Choisissez le cas de votre onduleur :

- **Onduleur avec carte réseau** (carte Eaton Network-M2, Network-M3, Gigabit ou ConnectUPS ; carte CyberPower RMCARD205/305) : activez **SNMP v1 ou v2c** dans l'interface web de la carte, et notez son adresse IP et sa communauté de lecture (souvent `public`). SNMPv3 n'est pas pris en charge. Les autres marques dont la carte implémente la MIB standard des onduleurs (RFC 1628) fonctionnent aussi.
- **Onduleur branché en USB** (Eaton Ellipse, 5E, 5S, 5SC ; CyberPower CP, VP, BR...) : branchez-le sur une machine qui fait tourner un serveur **NUT** (Network UPS Tools) : un Raspberry Pi, un NAS Synology (Panneau de configuration → Matériel et alimentation → UPS → activer le serveur réseau UPS, et autoriser l'IP de Gladys), un NAS QNAP, l'add-on NUT de Home Assistant... Le serveur écoute sur le port 3493.

Donnez à la carte ou au serveur NUT une **adresse IP fixe** (réservation DHCP) : un onduleur qui ne donne pas son numéro de série est identifié par son adresse.

## Installation

1. Dans Gladys, ouvrez **Intégrations**, puis le store des intégrations externes.
2. Cherchez **Eaton UPS / CyberPower** et cliquez sur **Installer**.
3. Attendez que le conteneur démarre : l'intégration apparaît dans la liste.

## Configuration

Ouvrez l'onglet **Configuration** de l'intégration :

- **Protocole** : `SNMP` pour une carte réseau, `NUT` pour un serveur NUT.
- **Adresses** : l'adresse IP (ou le nom) de chaque carte ou serveur NUT, séparées par des virgules, par exemple `192.168.1.20, 192.168.1.21`. Ajoutez le port après deux-points s'il n'est pas celui par défaut (`192.168.1.20:1161`). En NUT, l'adresse seule lit tous les onduleurs du serveur ; `ups@192.168.1.5` lit seulement l'onduleur nommé `ups`.
- **Version SNMP** et **communauté de lecture** : comme réglées sur la carte (v1 et `public` par défaut).
- **Communauté d'écriture** (SNMP, facultatif) ou **utilisateur et mot de passe NUT** (facultatif) : seulement pour lancer un test de la batterie ou couper l'alarme depuis Gladys. En NUT, le compte doit être déclaré dans `upsd.users` avec `instcmds = ALL` (ou les commandes utiles).
- **Intervalle de rafraîchissement** : fréquence de lecture des onduleurs, 30 secondes par défaut (10 secondes minimum).

Enregistrez, puis cliquez sur **Tester la connexion** : l'intégration liste chaque onduleur lu et les adresses qui ne répondent pas.

## Appareils

Ouvrez **Découverte** dans l'intégration : chaque onduleur apparaît comme un appareil (nommé d'après son modèle) que vous pouvez ajouter à une pièce. Selon ce que mesure votre onduleur, l'appareil a :

- **Sur batterie** (1 pendant une coupure) et **Batterie faible** ;
- **Charge de la batterie** (%) et **Autonomie** (minutes restantes) ;
- **Charge** (%) et **Puissance de sortie** (W) ;
- **Tension d'entrée**, **Tension de sortie** et **Tension de la batterie** (V) ;
- **Température de la batterie** (°C) ;
- **État**, un texte court (`Online`, `On battery, low battery`, `Online, replace battery`...).

Le badge de la carte de l'appareil affiche **Local** tant que l'onduleur répond, **Injoignable** quand il ne répond plus.

## Scènes et tableaux de bord

**Déclencheurs de scène** (Scènes → Nouvelle scène → déclencheur), chacun avec un filtre facultatif sur l'onduleur :

- **Coupure de courant (onduleur sur batterie)** : l'onduleur est passé du secteur à la batterie. Variables : nom de l'onduleur, charge de la batterie, autonomie restante.
- **Retour du courant** : l'onduleur est revenu sur secteur. Variables : nom de l'onduleur, durée de la coupure (secondes), charge de la batterie.
- **Batterie de l'onduleur faible** : l'onduleur va bientôt s'arrêter. Variables : nom de l'onduleur, charge de la batterie, autonomie restante.
- **Onduleur injoignable** : la carte ou le serveur NUT ne répond plus (après deux lectures ratées de suite).

Un déclencheur se produit au changement seulement, jamais au démarrage de l'intégration pendant une coupure déjà en cours. Exemple : _Coupure de courant_ → envoyer un message « {{triggerEvent.data.ups_name}} est sur batterie, {{triggerEvent.data.runtime_minutes}} min d'autonomie ».

**Actions de scène** :

- **Lire l'onduleur** : le lit maintenant et donne aux actions suivantes s'il est joignable, s'il est sur batterie, sa charge, son autonomie et son état.
- **Lancer un test de la batterie** : test rapide de la batterie. Sortie : test lancé (oui/non).
- **Couper l'alarme de l'onduleur** : coupe le bip pendant l'événement en cours. Sortie : alarme coupée (oui/non).

Les deux dernières demandent la communauté d'écriture (SNMP) ou le compte NUT. Une commande refusée par l'onduleur n'arrête pas la scène : testez la sortie dans une condition.

**Widget de tableau de bord « État de l'onduleur »** : charge de la batterie, autonomie, charge et puissance en tuiles en direct ; source d'alimentation, état de la batterie, connexion et tension d'entrée en liste d'états ; boutons **Actualiser**, **Tester batterie** (avec confirmation) et **Couper l'alarme**. Choisissez l'onduleur dans les réglages du widget (par défaut, le premier).

## Dépannage

- **Une carte SNMP ne répond pas** : vérifiez que SNMP v1/v2c est activé, la communauté, et que la carte accepte les requêtes de l'adresse IP de Gladys (certaines cartes filtrent les gestionnaires autorisés).
- **Un serveur NUT ne répond pas** : vérifiez que `upsd` écoute sur le réseau (`LISTEN 0.0.0.0 3493` dans `upsd.conf`) et pas seulement sur `127.0.0.1`, et que le pare-feu laisse passer le port 3493.
- **« L'onduleur a refusé la commande »** : la communauté d'écriture est fausse, ou le compte NUT n'a pas le droit `instcmds`, ou l'onduleur ne connaît pas la commande.

## Aide

Une question ou un problème ? Posez-la sur le [forum de la communauté Gladys](https://community.gladysassistant.com) ou ouvrez une issue sur le [dépôt GitHub](https://github.com/prohand/gladys-eaton-ups-cyberpower/issues).
