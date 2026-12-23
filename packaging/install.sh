#!/bin/sh
# Installation de Passerelle — Linux x86_64 avec systemd / Installs Passerelle on Linux x86_64 with systemd
# Usage : sudo ./install.sh [--lang fr|en] [--no-start] | sudo ./install.sh --uninstall [--purge]
set -eu

PREFIX=/usr/local
BIN="$PREFIX/bin/passerelle"
DOC="$PREFIX/share/doc/passerelle"
ETC=/etc/passerelle
UNIT=/etc/systemd/system/passerelle.service
HERE=$(cd "$(dirname "$0")" && pwd)
START=1; ACTION=install; PURGE=0

# Langue : --lang, sinon celle déjà réglée pour le service, PASSERELLE_LANG, celle du système, et le français
is_lang() { case "$1" in fr|en) return 0 ;; *) return 1 ;; esac; }
system_lang() {
  for v in "${PASSERELLE_LANG:-}" "${LC_ALL:-}" "${LC_MESSAGES:-}" "${LANG:-}"; do
    case "$v" in fr*) echo fr; return ;; en*) echo en; return ;; esac
  done
  echo fr
}
LANGUE=''; prev=''
for a in "$@"; do
  case "$a" in --lang=*) LANGUE=${a#--lang=} ;; esac
  if [ "$prev" = --lang ]; then LANGUE=$a; fi
  prev=$a
done
ASKED=$LANGUE
if ! is_lang "$LANGUE" && [ -r "$ETC/passerelle.env" ]; then
  LANGUE=$(sed -n 's/^PASSERELLE_LANG=//p' "$ETC/passerelle.env" | tail -n 1)
fi
if ! is_lang "$LANGUE"; then LANGUE=$(system_lang); fi
# t "texte français" "English text"
t() { if [ "$LANGUE" = en ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }

usage() {
  if [ "$LANGUE" = en ]; then
    cat <<'USAGE'
Usage:
  sudo ./install.sh              installs or upgrades, then starts the service
  sudo ./install.sh --lang en    language of this script, of the example files and of the service (fr or en)
  sudo ./install.sh --no-start   installs without enabling the service (image, Ansible…)
  sudo ./install.sh --uninstall  removes the binary and the service, keeps /etc/passerelle
  sudo ./install.sh --uninstall --purge   also removes the configuration and the user
USAGE
  else
    cat <<'USAGE'
Usage :
  sudo ./install.sh              installe ou met à jour, puis démarre le service
  sudo ./install.sh --lang fr    langue de ce script, des fichiers d’exemple et du service (fr ou en)
  sudo ./install.sh --no-start   installe sans activer le service (image, Ansible…)
  sudo ./install.sh --uninstall  supprime le binaire et le service, garde /etc/passerelle
  sudo ./install.sh --uninstall --purge   supprime aussi la configuration et l’utilisateur
USAGE
  fi
}
say() { printf '%s\n' "$(t "$1" "$2")"; }
die() { printf '%s%s\n' "$(t 'erreur : ' 'error: ')" "$(t "$1" "$2")" >&2; exit 1; }

prev=''
for a in "$@"; do
  if [ "$prev" = --lang ]; then prev=''; continue; fi
  case "$a" in
    --no-start) START=0 ;;
    --uninstall) ACTION=uninstall ;;
    --purge) PURGE=1 ;;
    --lang) prev=--lang ;;
    --lang=*) ;;
    -h|--help) usage; exit 0 ;;
    *) usage >&2; die "option inconnue : $a" "unknown option: $a" ;;
  esac
done
if [ -n "$ASKED" ] && ! is_lang "$ASKED" || [ "$prev" = --lang ]; then
  die "--lang attend fr ou en" "--lang expects fr or en"
fi

[ "$(id -u)" -eq 0 ] || die "lancez ce script avec sudo" "run this script with sudo"
has_systemd() { [ -d /run/systemd/system ]; }

if [ "$ACTION" = uninstall ]; then
  if has_systemd; then systemctl disable --now passerelle 2>/dev/null || true; fi
  rm -f "$UNIT" "$BIN"; rm -rf "$DOC"
  if has_systemd; then systemctl daemon-reload; fi
  if [ "$PURGE" -eq 1 ]; then
    rm -rf "$ETC"; userdel passerelle 2>/dev/null || true
    say "Passerelle supprimée, configuration et utilisateur compris." "Passerelle removed, configuration and user included."
  else
    say "Passerelle supprimée. Configuration conservée dans $ETC (--purge pour l’effacer)." \
      "Passerelle removed. Configuration kept in $ETC (--purge to erase it)."
  fi
  exit 0
fi

# --- Prérequis ---------------------------------------------------------------
[ "$(uname -m)" = x86_64 ] || die "architecture $(uname -m) non prise en charge : x86_64 requis" "architecture $(uname -m) is not supported: x86_64 required"
GLIBC=$(getconf GNU_LIBC_VERSION 2>/dev/null | awk '{print $2}') || true
[ -n "${GLIBC:-}" ] || die "glibc introuvable : les distributions musl (Alpine) ne sont pas prises en charge" \
  "glibc not found: musl distributions (Alpine) are not supported"
MAJ=${GLIBC%%.*}; MIN=${GLIBC#*.}; MIN=${MIN%%.*}
if [ "$MAJ" -lt 2 ] || { [ "$MAJ" -eq 2 ] && [ "$MIN" -lt 28 ]; }; then
  die "glibc $GLIBC trop ancienne : 2.28 minimum (RHEL 8, Debian 10, Ubuntu 20.04 ou plus récent)" \
    "glibc $GLIBC is too old: 2.28 at least (RHEL 8, Debian 10, Ubuntu 20.04 or later)"
fi
if [ "$START" -eq 1 ] && ! has_systemd; then
  die "systemd n’est pas actif sur cette machine : relancez avec --no-start" \
    "systemd is not running on this machine: run again with --no-start"
fi
if [ -f "$HERE/SHA256SUMS" ] && command -v sha256sum >/dev/null 2>&1; then
  (cd "$HERE" && sha256sum -c --quiet SHA256SUMS) || die "somme de contrôle invalide : archive corrompue ou modifiée" \
    "invalid checksum: the archive is corrupted or was modified"
fi

# --- Utilisateur système -------------------------------------------------------
if ! getent passwd passerelle >/dev/null 2>&1; then
  NOLOGIN=$(command -v nologin 2>/dev/null || echo /usr/sbin/nologin)
  useradd --system --user-group --no-create-home --home-dir /nonexistent --shell "$NOLOGIN" passerelle
  say "Utilisateur système passerelle créé." "System user passerelle created."
fi

# --- Fichiers ----------------------------------------------------------------
install -m 0755 "$HERE/bin/passerelle" "$BIN.new" && mv -f "$BIN.new" "$BIN"
install -d -m 0750 -o root -g passerelle "$ETC"
if [ ! -f "$ETC/passerelle.yaml" ]; then
  install -m 0640 -o root -g passerelle "$HERE/etc/$(t passerelle.yaml passerelle.en.yaml)" "$ETC/passerelle.yaml"
  say "Configuration d’exemple installée : $ETC/passerelle.yaml" "Example configuration installed: $ETC/passerelle.yaml"
else
  say "Configuration existante conservée : $ETC/passerelle.yaml" "Existing configuration kept: $ETC/passerelle.yaml"
fi
if [ ! -f "$ETC/passerelle.env" ]; then
  TOKEN=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
  ( umask 077; sed "s/^PASSERELLE_TOKEN=.*/PASSERELLE_TOKEN=$TOKEN/; s/^PASSERELLE_LANG=.*/PASSERELLE_LANG=$LANGUE/" \
      "$HERE/etc/$(t passerelle.env.example passerelle.env.en.example)" > "$ETC/passerelle.env" )
  say "Jeton d’API généré dans $ETC/passerelle.env" "API token generated in $ETC/passerelle.env"
elif [ -n "$ASKED" ]; then
  # Mise à jour avec --lang : seule la langue change dans le fichier existant
  if grep -q '^PASSERELLE_LANG=' "$ETC/passerelle.env"; then
    sed -i "s/^PASSERELLE_LANG=.*/PASSERELLE_LANG=$LANGUE/" "$ETC/passerelle.env"
  else
    printf '\nPASSERELLE_LANG=%s\n' "$LANGUE" >> "$ETC/passerelle.env"
  fi
fi
# Lu par systemd avant le démarrage du service : l’utilisateur passerelle n’a pas à y accéder,
# ce qui protège les secrets même si une validation Vector lit un fichier arbitraire.
chown root:root "$ETC/passerelle.env"; chmod 0600 "$ETC/passerelle.env"
install -d -m 0755 "$DOC"
install -m 0644 "$HERE/README.md" "$DOC/README.md"
install -m 0644 "$HERE/README.en.md" "$DOC/README.en.md"
for f in LICENSE NOTICE THIRD_PARTY_LICENSES/nodejs.txt; do
  if [ -f "$HERE/$f" ]; then install -m 0644 "$HERE/$f" "$DOC/$(basename "$f")"; fi
done
install -m 0644 "$HERE/systemd/passerelle.service" "$UNIT"
# AI help : la surcharge systemd (jeton par LoadCredential, cache) reste un exemple, à installer une fois le modèle prêt
if [ -f "$HERE/systemd/ai-help.conf" ]; then install -m 0644 "$HERE/systemd/ai-help.conf" "$DOC/ai-help.conf"; fi

export PASSERELLE_LANG="$LANGUE"
"$BIN" check-config --quiet --config "$ETC/passerelle.yaml" 2>/dev/null || { "$BIN" check-config --quiet --config "$ETC/passerelle.yaml" || true; die "la configuration $ETC/passerelle.yaml est invalide" "the configuration $ETC/passerelle.yaml is invalid"; }

# --- Service -----------------------------------------------------------------
if [ "$START" -eq 1 ]; then
  systemctl daemon-reload
  systemctl enable passerelle >/dev/null 2>&1
  if systemctl is-active --quiet passerelle; then systemctl restart passerelle; else systemctl start passerelle; fi
  sleep 1
  if systemctl is-active --quiet passerelle; then
    VERSION=$("$BIN" version | awk '{print $2}')
    say "Passerelle $VERSION est démarrée sur 127.0.0.1:8080." "Passerelle $VERSION is running on 127.0.0.1:8080."
    say "Journal : journalctl -u passerelle -f" "Log: journalctl -u passerelle -f"
  else
    journalctl -u passerelle -n 20 --no-pager >&2 || true
    die "le service n’a pas démarré" "the service did not start"
  fi
else
  say "Installation terminée sans démarrage. Pour lancer : systemctl daemon-reload && systemctl enable --now passerelle" \
    "Installed without starting. To start: systemctl daemon-reload && systemctl enable --now passerelle"
fi
