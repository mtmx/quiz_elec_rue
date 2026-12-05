/* =========================================================================
   Quiz Présidentielle 2022 × Panoramax
   ========================================================================= */

// ---------- Configuration ----------
const CONFIG = {
  geojsonUrl: "data/points_test5.geojson",          // ton fichier de points
  panoramaxApi: "https://api.panoramax.xyz/api", // méta-catalogue Panoramax
  nbQuestions: 10,
  // Les points sont supposés déjà bien couverts (qualité, urbain) : recherche courte et unique.
  // On essaie ces rayons (en mètres) dans l'ordre, et on s'arrête dès qu'une photo est trouvée.
  searchRadii: [50, 100],

  // --- Navigation par double-clic dans la rue ---
  doubleClic: { distMinM: 6, distMaxM: 40, distHorizonM: 25, hauteurCameraM: 2.5 },
};

// Les 12 candidats du 1er tour 2022, dans l'ordre d'affichage du menu.
// Le champ "candidat" du GeoJSON doit correspondre à l'un de ces noms
// (la comparaison ignore majuscules et accents, et accepte le nom seul : "Macron").
const CANDIDATS = [
  "Nathalie Arthaud",
  "Philippe Poutou",
  "Fabien Roussel",
  "Jean-Luc Mélenchon",
  "Anne Hidalgo",
  "Yannick Jadot",
  "Emmanuel Macron",
  "Jean Lassalle",
  "Valérie Pécresse",
  "Nicolas Dupont-Aignan",
  "Marine Le Pen",
  "Éric Zemmour",
];

// Couleur associée à chaque candidat (même ordre que ci-dessus)
const COULEURS = {
  "Nathalie Arthaud": "#a0190d",
  "Philippe Poutou": "#f7704a",
  "Fabien Roussel": "#cc0000",
  "Jean-Luc Mélenchon": "#dc2b1b",
  "Anne Hidalgo": "#f19ec8",
  "Yannick Jadot": "#41ab5d",
  "Emmanuel Macron": "#ffd75c",
  "Jean Lassalle": "#cfe9f7",
  "Valérie Pécresse": "#78bce0",
  "Nicolas Dupont-Aignan": "#0089c4",
  "Marine Le Pen": "#83726d",
  "Éric Zemmour": "#131413",
};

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
// Pas de filtre : on prend simplement la photo la plus proche.
async function findPicture([lon, lat]) {
  for (const r of CONFIG.searchRadii) {
    const dLat = r / 111320;
    const dLon = r / (111320 * Math.cos((lat * Math.PI) / 180));
    const bbox = [lon - dLon, lat - dLat, lon + dLon, lat + dLat].join(",");
    try {
      const res = await fetch(`${CONFIG.panoramaxApi}/search?bbox=${bbox}&limit=20`);
      if (!res.ok) continue;
      const data = await res.json();
      const feats = (data.features || []).filter((f) => f.geometry?.coordinates && f.collection);
      if (feats.length === 0) continue;
      let best = feats[0], bestD = Infinity;
      for (const f of feats) {
        const d = distance(f.geometry.coordinates, [lon, lat]);
        if (d < bestD) { best = f; bestD = d; }
      }
      const [plon, plat] = best.geometry.coordinates;
      return { id: best.id, sequence: best.collection, lon: plon, lat: plat };
    } catch (e) {
      console.warn("Erreur API Panoramax :", e);
    }
  }
  return null;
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
  enableDoubleClickMove(viewer, [picture.lon, picture.lat]);
}

// ---------- Navigation par double-clic ----------
/** Position à `dist` mètres de [lon, lat] dans la direction `heading` (degrés, 0 = nord). */
function destination([lon, lat], heading, dist) {
  const h = (heading * Math.PI) / 180;
  return [
    lon + (dist * Math.sin(h)) / (111320 * Math.cos((lat * Math.PI) / 180)),
    lat + (dist * Math.cos(h)) / 111320,
  ];
}

/**
 * Double-clic dans la photo → on avance vers l'endroit cliqué.
 * Cap = cap de la vue + écart horizontal du clic ; distance estimée d'après la hauteur du clic
 * (plus il est bas, plus c'est proche). On demande ensuite à Panoramax la photo la plus proche.
 */
function enableDoubleClickMove(viewer, startPos) {
  const D = CONFIG.doubleClic;
  let here = startPos;
  let tries = 0;

  const attach = () => {
    const psv = viewer.psv;
    if (!psv || typeof psv.addEventListener !== "function") {
      if (viewer.isConnected && tries++ < 75) setTimeout(attach, 200);
      else console.warn("Double-clic : visionneuse introuvable, navigation par double-clic désactivée.");
      return;
    }

    psv.addEventListener("picture-loaded", (e) => {
      const d = e.detail ?? e.data;
      if (d && Number.isFinite(d.lon) && Number.isFinite(d.lat)) here = [d.lon, d.lat];
    });

    psv.addEventListener("dblclick", (e) => {
      try {
        const d = e.data;
        if (!d || !here) return;
        const center = psv.getPosition(); // { yaw, pitch } en radians
        let dYaw = d.yaw - center.yaw;
        dYaw = Math.atan2(Math.sin(dYaw), Math.cos(dYaw)); // ramené dans [-π, π]
        const heading = (psv.getXY().x + (dYaw * 180) / Math.PI + 360) % 360;

        // Clic sous l'horizon : distance = hauteur caméra / tan(angle sous l'horizon)
        const dist = d.pitch < -0.08
          ? Math.min(D.distMaxM, Math.max(D.distMinM, D.hauteurCameraM / Math.tan(-d.pitch)))
          : D.distHorizonM;

        const [lon, lat] = destination(here, heading, dist);
        psv.goToPosition(lat, lon);
      } catch (err) {
        console.warn("Double-clic : déplacement impossible", err);
      }
    });
  };
  attach();
}

// ---------- Déroulé du quiz ----------
/** Pioche des points jusqu'à en trouver un avec photo. null si le paquet est épuisé. */
async function prepare() {
  while (pool.length > 0) {
    const point = pool.pop();
    const picture = await findPicture(point.coords);
    if (picture) return { point, picture };
    console.warn("Pas de photo Panoramax près de", point.coords, "— point suivant.");
  }
  return null;
}

let upcoming = null; // question suivante, préparée pendant que l'utilisateur répond

function startQuiz() {
  pool = shuffle(allPoints);
  questions = [];
  upcoming = null;
  show("quiz");
  nextQuestion();
}

async function nextQuestion() {
  if (questions.length >= CONFIG.nbQuestions) {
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

  const ready = await (upcoming ?? prepare());
  upcoming = null;
  if (!ready) return endQuiz();
  const { point, picture } = ready;

  // Pendant que l'utilisateur réfléchit, on prépare déjà la question suivante.
  if (questions.length + 1 < CONFIG.nbQuestions) upcoming = prepare();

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
    b.style.setProperty("--cand", COULEURS[c] || "#999");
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

  const isLast = questions.length >= Math.min(CONFIG.nbQuestions, allPoints.length);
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
