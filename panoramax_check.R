# =============================================================================
# Vérifier qu'une photo Panoramax existe près d'un point
# Dépendances : httr2, jsonlite (+ sf pour la fonction sur GeoJSON)
#   install.packages(c("httr2", "jsonlite", "sf"))
# =============================================================================

library(httr2)

# Distance en mètres entre deux points (formule de haversine)
.distance_m <- function(lon1, lat1, lon2, lat2) {
  rad <- pi / 180
  dlat <- (lat2 - lat1) * rad
  dlon <- (lon2 - lon1) * rad
  a <- sin(dlat / 2)^2 + cos(lat1 * rad) * cos(lat2 * rad) * sin(dlon / 2)^2
  2 * 6371000 * asin(sqrt(a))
}

#' Cherche la photo Panoramax la plus proche d'un point
#'
#' @param lon,lat Coordonnées du point (WGS84, degrés décimaux)
#' @param rayon   Distance maximale en mètres (100 par défaut)
#' @param api     URL de l'API Panoramax (méta-catalogue par défaut, le même que l'appli)
#' @return Un data.frame d'une ligne : disponible (TRUE/FALSE), distance_m,
#'         picture_id, sequence_id, date, url (lien pour voir la photo)
panoramax_photo_proche <- function(lon, lat, rayon = 100,
                                   api = "https://api.panoramax.xyz/api") {
  vide <- data.frame(disponible = FALSE, distance_m = NA_real_,
                     picture_id = NA_character_, sequence_id = NA_character_,
                     date = NA_character_, url = NA_character_)

  # Boîte englobante d'environ "rayon" mètres autour du point
  dlat <- rayon / 111320
  dlon <- rayon / (111320 * cos(lat * pi / 180))
  bbox <- paste(lon - dlon, lat - dlat, lon + dlon, lat + dlat, sep = ",")

  resp <- tryCatch(
    request(api) |>
      req_url_path_append("search") |>
      req_url_query(bbox = bbox, limit = 100) |>
      req_retry(max_tries = 3) |>
      req_timeout(30) |>
      req_perform(),
    error = function(e) {
      warning(sprintf("Erreur API pour (%f, %f) : %s", lon, lat, conditionMessage(e)))
      NULL
    }
  )
  if (is.null(resp)) { vide$disponible <- NA; return(vide) }

  feats <- resp_body_json(resp)$features
  if (length(feats) == 0) return(vide)

  coords <- t(vapply(feats, function(f) unlist(f$geometry$coordinates)[1:2], numeric(2)))
  d <- .distance_m(lon, lat, coords[, 1], coords[, 2])
  i <- which.min(d)
  if (d[i] > rayon) return(vide)   # la boîte est carrée : on vérifie le vrai rayon

  f <- feats[[i]]
  data.frame(
    disponible  = TRUE,
    distance_m  = round(d[i], 1),
    picture_id  = f$id,
    sequence_id = f$collection,
    date        = if (is.null(f$properties$datetime)) NA_character_ else f$properties$datetime,
    url         = paste0(api, "/pictures/", f$id, "/sd.jpg")
  )
}

#' Vérifie tous les points d'un fichier GeoJSON
#'
#' @param chemin Chemin du GeoJSON (celui de l'appli)
#' @param rayon  Distance maximale en mètres
#' @param pause  Pause entre deux requêtes (secondes), pour ménager l'API
#' @return L'objet sf d'origine avec les colonnes de panoramax_photo_proche() ajoutées
panoramax_verifier_geojson <- function(chemin, rayon = 100, pause = 0.2) {
  pts <- sf::st_read(chemin, quiet = TRUE)
  pts <- sf::st_transform(pts, 4326)
  xy <- sf::st_coordinates(pts)

  res <- vector("list", nrow(pts))
  for (k in seq_len(nrow(pts))) {
    res[[k]] <- panoramax_photo_proche(xy[k, 1], xy[k, 2], rayon = rayon)
    message(sprintf("[%d/%d] %s", k, nrow(pts),
                    if (isTRUE(res[[k]]$disponible))
                      paste0("photo à ", res[[k]]$distance_m, " m")
                    else "AUCUNE PHOTO"))
    Sys.sleep(pause)
  }
  out <- cbind(pts, do.call(rbind, res))

  n_ok <- sum(out$disponible, na.rm = TRUE)
  message(sprintf("\n%d / %d points ont une photo à moins de %d m.",
                  n_ok, nrow(out), rayon))
  out
}

# ----------------------------------------------------------------------------
# Exemples
# ----------------------------------------------------------------------------
# Un seul point :
# panoramax_photo_proche(lon = 2.4415, lat = 48.8615)
#
# Tout le fichier de l'appli, puis lister les points sans photo :
# res <- panoramax_verifier_geojson("data/points.geojson")
# res[!res$disponible, c("candidat", "lieu")]
