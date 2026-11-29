/* =========================================================================
   Quiz Présidentielle 2022 × Panoramax
   ========================================================================= */

// ---------- Configuration ----------
const CONFIG = {
  geojsonUrl: "data/points_test2.geojson",          // ton fichier de points
  panoramaxApi: "https://api.panoramax.xyz/api", // méta-catalogue Panoramax
  nbQuestions: 10,
  // Rayons de recherche successifs (mètres) autour du point pour trouver une photo
  searchRadii: [30, 80, 200],
};

// Les 12 candidats du 1er tour 2022 (ordre officiel du tirage au sort).
// Le champ "candidat" du GeoJSON doit correspondre à l'un de ces noms
// (la comparaison ignore majuscules et accents, et accepte le nom seul : "Macron").
const CANDIDATS = [
  "Nathalie Arthaud",
  "Fabien Roussel",
  "Emmanuel Macron",
  "Jean Lassalle",
  "Marine Le Pen",
  "Éric Zemmour",
  "Jean-Luc Mélenchon",
  "Anne Hidalgo",
  "Yannick Jadot",
  "Valérie Pécresse",
  "Philippe Poutou",
  "Nicolas Dupont-Aignan",
];

// ---------- État ----------
let allPoints = [];   // tous les points du GeoJSON
let pool = [];        // points mélangés pas encore utilisés dans la partie
let questions = [];   // questions jouées : { point, picture, answer, correct }
let current = null;

// ---------- Raccourcis DOM ----------
const $ = (id) => document.getElementById(id);
const screens = { start: $("screen-start"), quiz: $("screen-quiz"), end: $("screen-end") };

function show(name) {
  for (const [key, el] of Object.entries(screens)) el.hidden = key !== name;
}

// ---------- Utilitaires ----------
const normalize = (s) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z]/g, "");

/** Clé indépendante de l'ordre des mots : "PÉCRESSE Valérie" et "Valérie Pécresse"
 *  donnent toutes deux "pecresse valerie". */
const nameKey = (s) =>
  String(s ?? "")
    .split(/[\s\-']+/)
    .map(normalize)
    .filter(Boolean)
    .sort()
    .join(" ");

/** Retrouve le nom officiel du candidat à partir de la valeur du GeoJSON.
 *  Accepte "PÉCRESSE Valérie", "Valérie Pécresse", "LE PEN Marine", "Pécresse"… */
function matchCandidat(value) {
  const key = nameKey(value);
  if (!key) return null;
  const exact = CANDIDATS.find((c) => nameKey(c) === key);
  if (exact) return exact;
  // Nom seul ("Macron", "Le Pen") : tous les mots donnés doivent appartenir au candidat
  const words = key.split(" ");
  const partial = CANDIDATS.filter((c) => {
    const cw = nameKey(c).split(" ");
    return words.every((w) => cw.includes(w));
  });
  return partial.length === 1 ? partial[0] : null;
}

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function escapeHtml(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])
  );
}

/** Distance approximative en mètres entre deux points [lon, lat]. */
function distance([lon1, lat1], [lon2, lat2]) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// ---------- Chargement du GeoJSON ----------
async function loadPoints() {
  const res = await fetch(CONFIG.geojsonUrl);
  if (!res.ok) throw new Error(`Impossible de charger ${CONFIG.geojsonUrl} (HTTP ${res.status})`);
  const geo = await res.json();

  const points = [];
  for (const f of geo.features || []) {
    const p = f?.properties || {};
    // Coordonnées : la géométrie en priorité, sinon les propriétés lon/lat
    let coords = f?.geometry?.type === "Point" ? f.geometry.coordinates : null;
    if (!coords && p.lon != null && p.lat != null) coords = [Number(p.lon), Number(p.lat)];
    if (!coords || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) {
      console.warn("Point sans coordonnées valides, ignoré :", p);
      continue;
    }
    const candidat = matchCandidat(p.candidat);
    if (!candidat) {
      console.warn("Candidat non reconnu, point ignoré :", p);
      continue;
    }
    points.push({
      coords: [coords[0], coords[1]], // [lon, lat] (CRS84 / WGS84)
      candidat,
      explication: p.explication || "",
      lieu: p.lieu || "",  // affiché seulement dans le bilan (il donnerait un indice)
    });
  }
  if (points.length === 0) throw new Error("Aucun point valide dans le GeoJSON.");
  return points;
}

// ---------- Recherche d'une photo Panoramax près d'un point ----------
async function findPicture([lon, lat]) {
  for (const r of CONFIG.searchRadii) {
    const dLat = r / 111320;
    const dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
    const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].join(",");
    const url = `${CONFIG.panoramaxApi}/search?bbox=${bbox}&limit=30`;

    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const data = await res.json();
      const feats = (data.features || []).filter((f) => f.geometry?.coordinates && f.collection);
      if (feats.length === 0) continue;

      feats.sort(
        (a, b) => distance(a.geometry.coordinates, [lon, lat]) - distance(b.geometry.coordinates, [lon, lat])
      );
      const best = feats[0];
      return { id: best.id, sequence: best.collection };
    } catch (e) {
      console.warn("Erreur API Panoramax :", e);
    }
  }
  return null; // aucune photo trouvée
}

// ---------- Affichage de la photo ----------
function showViewer(picture) {
  const container = $("viewer-container");
  container.innerHTML = "";

  // On recrée la visionneuse à chaque question : plus simple et plus fiable.
  const viewer = document.createElement("pnx-photo-viewer");
  viewer.setAttribute("endpoint", CONFIG.panoramaxApi);
  viewer.setAttribute("sequence", picture.sequence);
  viewer.setAttribute("picture", picture.id);
  // Pas de légende ni de mini-carte : elles révéleraient l'adresse du lieu.
  // Les flèches de déplacement dans la photo restent disponibles.
  viewer.setAttribute("widgets", "false");
  viewer.setAttribute("url-parameters", "false");
  container.appendChild(viewer);
}

// ---------- Déroulé du quiz ----------
function startQuiz() {
  pool = shuffle(allPoints);
  questions = [];
  show("quiz");
  nextQuestion();
}

async function nextQuestion() {
  if (questions.length >= CONFIG.nbQuestions || pool.length === 0) {
    return endQuiz();
  }

  const num = questions.length + 1;
  const total = Math.min(CONFIG.nbQuestions, allPoints.length);
  $("progress").textContent = `Question ${num} / ${total}`;
  $("question-label").textContent = `Question ${num}`;
  $("feedback").hidden = true;
  renderChoices(true);

  $("viewer-container").innerHTML = "";
  $("viewer-status").hidden = false;
  $("viewer-status").textContent = "Recherche d'une photo…";

  // On pioche des points jusqu'à en trouver un couvert par Panoramax.
  let point, picture;
  while (pool.length > 0) {
    point = pool.pop();
    picture = await findPicture(point.coords);
    if (picture) break;
    console.warn("Pas de photo Panoramax près de", point.coords, "— point suivant.");
    point = null;
  }

  if (!point) return endQuiz();

  current = { point, picture, answer: null, correct: false };
  $("viewer-status").hidden = true;
  showViewer(picture);
  renderChoices(false);
}

function renderChoices(disabled) {
  const box = $("choices");
  box.innerHTML = "";
  for (const c of CANDIDATS) {
    const b = document.createElement("button");
    b.className = "btn choice";
    b.textContent = c;
    b.disabled = disabled;
    b.addEventListener("click", () => answer(c));
    box.appendChild(b);
  }
}

function answer(choice) {
  if (!current || current.answer) return;
  current.answer = choice;
  current.correct = choice === current.point.candidat;
  questions.push(current);

  for (const b of $("choices").children) {
    b.disabled = true;
    if (b.textContent === current.point.candidat) b.classList.add("correct");
    else if (b.textContent === choice) b.classList.add("wrong");
  }

  const verdict = $("verdict");
  verdict.className = "verdict " + (current.correct ? "ok" : "ko");
  verdict.textContent = current.correct
    ? "Bonne réponse !"
    : `Raté — la bonne réponse était ${current.point.candidat}.`;
  // Le lieu n'est révélé qu'après la réponse (avant, il donnerait un indice)
  const lieu = $("lieu");
  lieu.textContent = current.point.lieu ? `📍 ${current.point.lieu}` : "";
  lieu.hidden = !current.point.lieu;
  $("explanation").textContent = current.point.explication;

  const isLast = questions.length >= CONFIG.nbQuestions || pool.length === 0;
  $("btn-next").textContent = isLast ? "Voir le bilan" : "Question suivante";
  $("feedback").hidden = false;
  // Sur un petit écran, le bloc de résultat peut être sous la liste : on le fait apparaître
  $("feedback").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function endQuiz() {
  show("end");
  $("progress").textContent = "";
  $("viewer-container").innerHTML = "";

  const score = questions.filter((q) => q.correct).length;
  const total = questions.length;
  $("final-score").textContent = `${score} / ${total}`;

  const ratio = total ? score / total : 0;
  $("final-comment").textContent =
    ratio >= 0.8 ? "Excellent, tu lis le paysage électoral comme personne !"
    : ratio >= 0.5 ? "Pas mal du tout !"
    : ratio > 0 ? "Pas facile, hein ? Retente ta chance."
    : "La géographie électorale réserve des surprises…";

  $("recap").innerHTML = questions
    .map((q) => {
      const [lon, lat] = q.point.coords;
      const link = `https://api.panoramax.xyz/#focus=pic&pic=${encodeURIComponent(q.picture.id)}&map=17/${lat}/${lon}`;
      return `<li>
        <span class="tag ${q.correct ? "ok" : "ko"}">${q.correct ? "✓" : "✗"}</span>
        ${q.point.lieu ? `<strong>${escapeHtml(q.point.lieu)}</strong> — ` : ""}
        Réponse : <strong>${escapeHtml(q.point.candidat)}</strong>
        ${q.correct ? "" : `(tu as répondu ${escapeHtml(q.answer)})`}<br />
        <span class="muted">${escapeHtml(q.point.explication)}</span><br />
        <a href="${link}" target="_blank" rel="noopener">Revoir sur Panoramax</a>
      </li>`;
    })
    .join("");
}

// ---------- Initialisation ----------
$("btn-start").addEventListener("click", startQuiz);
$("btn-next").addEventListener("click", nextQuestion);
$("btn-restart").addEventListener("click", startQuiz);

loadPoints()
  .then((pts) => {
    allPoints = pts;
    $("btn-start").disabled = false;
    $("btn-start").textContent = "Commencer";
  })
  .catch((err) => {
    console.error(err);
    $("btn-start").textContent = "Indisponible";
    const e = $("start-error");
    e.hidden = false;
    e.textContent = err.message +
      (location.protocol === "file:" ? " — Lance l'appli via un petit serveur local (voir README)." : "");
  });
