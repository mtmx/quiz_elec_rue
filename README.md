# Quiz Présidentielle 2022 × Panoramax

Devine, à partir d'une vue de rue Panoramax, quel candidat a réalisé un score remarquable
dans le bureau de vote voisin au 1er tour de la présidentielle 2022.

## Lancer en local

Le navigateur refuse de charger le GeoJSON si on ouvre `index.html` en double-cliquant
(protocole `file://`). Il faut un petit serveur local, depuis le dossier du projet :

```bash
python3 -m http.server 8000
```

puis ouvrir http://localhost:8000

## Format du fichier `data/points.geojson`

Chaque point = une question possible :

```json
{
  "type": "Feature",
  "geometry": { "type": "Point", "coordinates": [2.4415, 48.8615] },
  "properties": {
    "candidat": "MÉLENCHON Jean-Luc",
    "explication": "Ta phrase expliquant le résultat.",
    "lieu": "Facultatif : nom du quartier, affiché seulement dans le bilan"
  }
}
```

- Les coordonnées sont dans l'ordre **[longitude, latitude]** (norme GeoJSON).
- `candidat` : « NOM Prénom » (ex. `PÉCRESSE Valérie`, `LE PEN Marine`), « Prénom Nom »
  ou nom seul ; l'ordre des mots, les majuscules et les accents ne comptent pas.
- Les propriétés `lon` / `lat` sont facultatives : elles servent seulement si la géométrie manque.
- Projection attendue : WGS84 / CRS84 (longitude, latitude en degrés), comme un export QGIS ou `sf::st_write()`. Un point au candidat non reconnu est ignoré
  (message dans la console du navigateur).

## Réglages

En haut de `app.js`, l'objet `CONFIG` :
- `nbQuestions` : nombre de questions (10) ;
- `searchRadii` : rayons de recherche d'une photo autour du point (30, 80 puis 200 m).
  Si aucune photo n'est trouvée, le point est sauté et un autre est tiré.

## Publier sur GitHub Pages

1. Pousser le dossier dans un dépôt GitHub.
2. *Settings → Pages → Deploy from a branch*, branche `main`, dossier `/ (root)`.
3. L'appli sera en ligne sur `https://<ton-pseudo>.github.io/<nom-du-depot>/`.

Aucune étape de build : c'est du HTML/CSS/JS pur.
