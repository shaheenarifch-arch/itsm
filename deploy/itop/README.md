# iTop on the Bhaddru VM (ITSM Phase 1, step 1)

`install.sh` installs [iTop](https://www.combodo.com/itop) (open-source ITSM/CMDB) on the existing
Google Cloud e2-micro VM (Ubuntu, ~1 GB RAM + 2 GB swap), next to Caddy and the Bhaddru agent. No VM resize, so cost stays $0.

iTop is served on **127.0.0.1:8090 only**. It is not public; reach it through an SSH tunnel.

## What the script does
- Installs PHP-FPM (distro default; check the [iTop requirements](https://www.itophub.io/wiki/page?id=latest:install:requirements) match the PHP version) with the needed extensions, and MariaDB.
- Tunes MariaDB and PHP-FPM for low memory (below).
- Downloads the latest stable iTop release from the official [GitHub releases](https://github.com/Combodo/iTop/releases) and verifies it against the SHA-256 digest GitHub publishes for that file. Pin a release with `ITOP_TAG=<tag>`, or pass your own `ITOP_URL` and `ITOP_SHA256` (for example from [SourceForge](https://sourceforge.net/projects/itop/files/)). With no digest available the script stops unless you set `ITOP_ALLOW_UNVERIFIED=1`.
- Installs to `/var/www/itop`; creates DB `itop` and user `itop` with a random password in `/etc/itsm/env` (root, mode 600). The password is printed once at the end of the first run.
- Writes `/etc/caddy/conf.d/itsm.caddy`. `/etc/caddy/Caddyfile` is never overwritten; `import /etc/caddy/conf.d/*.caddy` is appended only if missing, then `caddy validate` runs before reload (on failure the Caddyfile is restored).
- Installs a nightly systemd timer (`itsm-backup.timer`, ~03:30) writing DB dump + `conf/` to `/var/backups/itsm/`, keeping 7 days.

Safe to re-run. An already-configured iTop install in `/var/www/itop` is not modified (upgrades are manual).

## Run (from Cloud Shell)
```bash
gcloud compute ssh <vm-name> --zone <zone>
git clone https://github.com/shaheenarifch-arch/itsm && cd itsm
sudo bash deploy/itop/install.sh
```
Then open the tunnel from Cloud Shell and run the setup wizard:
```bash
gcloud compute ssh <vm-name> --zone <zone> -- -L 8090:127.0.0.1:8090
# browse to http://127.0.0.1:8090/ (Cloud Shell: Web Preview on port 8090)
```
Wizard choices: fresh install; DB server `127.0.0.1`, user/DB from `/etc/itsm/env` (`sudo cat /etc/itsm/env`);
ITIL modules: Incident, User Request, Change, Problem, CMDB (Configuration Management), Service Management.
Afterwards: `sudo chmod -R a-w /var/www/itop/conf`.

### Wizard through Cloud Shell Web Preview
Web Preview reaches iTop as `127.0.0.1:8090` and hides its own address, so the wizard's scripts and styles
point at `127.0.0.1:8090` and it can't get past step 1. Switch the Caddy snippet to the preview address while
the wizard runs, then switch it back:
```bash
sudo bash deploy/itop/wizard-preview.sh on <preview-host>   # e.g. 8090-cs-1234.cs-us-east1-xxxx.cloudshell.dev
# ... run the wizard; on "Miscellaneous parameters" set Application URL to http://127.0.0.1:8090/
sudo bash deploy/itop/wizard-preview.sh off
```
The original snippet is kept in `/root/itsm.caddy.orig`; the script validates with `caddy validate` before
reloading and restores the original if validation fails. See [Cloud Shell Web Preview](https://cloud.google.com/shell/docs/using-web-preview).

## Memory notes
| Component | Setting |
|---|---|
| MariaDB | `innodb_buffer_pool_size=64M`, `performance_schema=OFF`, `max_connections=20`, `key_buffer_size=8M`, tmp tables 16M, `thread_cache_size=4` (`/etc/mysql/mariadb.conf.d/99-itsm-lean.cnf`) |
| PHP-FPM | dedicated `itop` pool, `pm=ondemand`, `max_children=3`, idle timeout 20s, `memory_limit=256M` per request, stock `www` pool disabled |
| opcache | 32 MB, 4 MB interned strings, 4000 files |

Expected RAM: MariaDB ~100–150 MB resident; PHP-FPM 0 when idle, ~40–80 MB per active worker (up to ~3). Idle total
roughly 120–170 MB; ~300–400 MB under load, plus Caddy and the agent. The setup wizard is the heaviest step, so expect swap use
then; avoid running it while other heavy jobs run. Check with `free -m`.

## Restore a backup
```bash
ls /var/backups/itsm/
. /etc/itsm/env   # as root: sudo -i
gunzip -c /var/backups/itsm/db-<stamp>.sql.gz | mariadb "$ITSM_DB_NAME"
tar -xzf /var/backups/itsm/conf-<stamp>.tar.gz -C /var/www/itop
chown -R www-data:www-data /var/www/itop/conf
```
Run a manual backup any time with `sudo /usr/local/sbin/itsm-backup`.

## Uninstall
`sudo bash deploy/itop/uninstall.sh` removes iTop, the PHP pool, the timer and the Caddy snippet; backups and the database are kept.
`--purge-db` also writes a final dump, then drops the DB/user and `/etc/itsm/env`.

## Docs
- Installation: https://www.itophub.io/wiki/page?id=latest:install:start
- REST/JSON API: https://www.itophub.io/wiki/page?id=latest:advancedtopics:rest
- iTop documentation home: https://www.itophub.io/wiki

## Follow-up
The Bhaddru repo's `install.sh` must keep the `import /etc/caddy/conf.d/*.caddy` line when it rewrites the Caddyfile.
