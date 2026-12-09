#!/bin/sh
# Runs after removing Lyceum (deb/rpm). electron-builder's default script ran
# on upgrades too and called `update-alternatives --remove lyceum /usr/bin/lyceum`
# (the link instead of the target), which exits 2 and makes dnf report
# "Transaction failed" on every upgrade. Only clean up on a real uninstall and
# never fail the package transaction.
#
# rpm passes the number of remaining installs ($1 = 0 on erase, 1 on upgrade);
# deb passes the action (remove, purge, upgrade, ...).

case "$1" in
  0|remove|purge) ;;
  *) exit 0 ;;
esac

if command -v update-alternatives >/dev/null 2>&1; then
  update-alternatives --remove lyceum /opt/Lyceum/resources/cli/lyceum >/dev/null 2>&1 || true
  update-alternatives --remove lyceum /opt/Lyceum/lyceum >/dev/null 2>&1 || true
fi

# Command-line man pages and completions linked by linux-after-install.sh.
for link in /usr/share/man/man1/lyceum.1 /usr/share/man/man1/lyceum-*.1 \
  /usr/share/bash-completion/completions/lyceum /usr/share/zsh/site-functions/_lyceum \
  /usr/share/fish/vendor_completions.d/lyceum.fish; do
  case "$(readlink "$link" 2>/dev/null)" in
    /opt/Lyceum/*) rm -f "$link" ;;
  esac
done

# Remove a dangling link (plain symlink installs, or alternatives already gone).
if [ -L /usr/bin/lyceum ] && [ ! -e /usr/bin/lyceum ]; then
  rm -f /usr/bin/lyceum
fi

exit 0
