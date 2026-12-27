# Backup, restore y recuperación

- **Fecha:** 2026-12-27
- **Alcance:** copia cifrada local de SQLite (`memorium backup`), restore validado, export/import lógico y recuperación ante fallos. Passphrase siempre por env, fichero o stdin; **nunca** por argv.
- **Referencias:** [selfhost.md](selfhost.md#8-backup-restore-y-salud) · [administration.md](administration.md) · [troubleshooting.md](troubleshooting.md) · [SECURITY.md](../SECURITY.md).

## 1. Qué es un backup

`memorium backup` hace un snapshot consistente de SQLite (API de backup con WAL) y lo cifra:

- **Formato:** `.mrmbk` con cabecera `MRMBK1`; AES-256-GCM, clave derivada `scrypt` (sal aleatoria 16 B; `N=16384, r=8, p=1`), IV 12 B, tag 16 B.
- **Manifest:** `<archivo>.manifest.json` con `format/version/created_at/algorithm/kdf/sqlite_schema_version/database_sha256/encrypted_sha256/bytes/verified_at`.
- **Verificación inmediata:** el backup se descifra y verifica al crearse; si no coincide, falla y no deja un backup válido.
- **Estado local:** `<data-dir>/backup-state.json` (0600) guarda `latest` y `last_restore`; lo consultan `health`, `doctor` y métricas de operación.
- **No incluye** la passphrase ni el fichero de estado: guárdalos fuera del directorio de datos y de los `.mrmbk`.

## 2. Crear un backup

```bash
# Passphrase SOLO por variable, fichero 0600 o stdin
export MEMORIUM_BACKUP_PASSPHRASE_FILE=~/.memorium-backup-passphrase
memorium backup --out ./backups/memorium-$(date +%F).mrmbk --json

# Alternativas
MEMORIUM_BACKUP_PASSPHRASE_FILE=~/.pp memorium backup --out ./backups/b.mrmbk
memorium backup --passphrase-file ~/.pp --out ./backups/b.mrmbk --json
memorium backup --passphrase-stdin --out ./backups/b.mrmbk --json < ~/.pp
```

- Longitud mínima de passphrase: 8 caracteres. Usa una frase larga aleatoria y guárdala en un gestor de secretos.
- El flag de argv para passphrase no existe: cualquier intento devuelve error estructurado.
- Copia los dos ficheros (`*.mrmbk` y `*.manifest.json`) **fuera del host** (otro disco, almacenamiento cifrado, gestor de copias). Un backup en el mismo volumen no protege ante pérdida del volumen.
- `doctor`/`health` marcan `degraded` si el último backup verificado tiene más de `backup_max_age_hours` (168 h por defecto) o no existe. El healthcheck de Docker exige `status=ok`, por lo que un contenedor sin backup reciente aparecerá `unhealthy` hasta que hagas uno.

## 3. Prueba de restore (drill)

Haz un drill periódico, no solo cuando algo falle:

```bash
# 1) Detén el servicio (imprescindible: la base abierta no se puede sustituir)
#    Docker: docker compose -f deploy/docker-compose.yml stop memorium
#    systemd: sudo systemctl stop memorium

# 2) Restaura en el data-dir del servicio
memorium restore ./backups/memorium.mrmbk \
  --passphrase-file ~/.pp --data-dir <data-dir> --json

# 3) Arranca y verifica
memorium doctor --data-dir <data-dir> --json
memorium health --data-dir <data-dir> --json
```

Comportamiento de `restore`:

1. Valida manifest, checksum cifrado y hash del snapshot.
2. Descifra y comprueba integridad SQLite, FKs y checksums de migraciones.
3. **Rechaza esquemas más nuevos** que el binario actual (no degrada datos).
4. Conserva la base actual como `memorium.db.pre-restore-<ts>` y elimina `-wal`/`-shm` antes de sustituir atómicamente.
5. Reabre aplicando migraciones ascendentes pendientes.

Si la passphrase es incorrecta o el archivo fue manipulado, falla sin tocar la base. `--passphrase-file`, `--passphrase-stdin` y `MEMORIUM_BACKUP_PASSPHRASE*` son las únicas vías.

## 4. Restauración de desastre sin backup válido

- Base corrupta: `memorium doctor --json` identifica integridad/FKs/FTS/audit. No edites SQLite a mano sobre el único volumen; intenta `PRAGMA integrity_check` en una copia y restaura un backup.
- Volumen perdido: recrea `deploy/docker-compose.yml` (volumen `/data`), restaura el `.mrmbk` con el servicio parado y vuelve a arrancar.
- Borrado accidental de observaciones/skills: `memorium delete` es soft delete por defecto (recuperable con `get --include-deleted`/admin); `--hard` y `forget-subject` son definitivos. Restaura desde backup/export si lo necesitas.

## 5. Export/import lógico (complemento)

El backup es físico (toda la base). El export JSON v2 es lógico y selectivo:

```bash
memorium export --project demo --out export.json --json
MEMORIUM_EXPORT_PASSPHRASE_FILE=~/.export-pp \
  memorium export --out export.mrmex --encrypt --json
memorium import export.mrmex --passphrase-file ~/.export-pp --data-dir <limpio> --json
```

- `schema_version: 2` incluye observaciones, skills, outcomes, contextos, reglas, journal, relaciones, pins, consolidaciones y versiones; `schema_version: 1` se acepta con adaptador legacy.
- Checksum SHA-256, referencias y recuentos se validan antes de escribir; import es transaccional y atómico ante fallo.
- `private`, prompts y borradores se excluyen por defecto (`scope_forbidden`/filtros); los opt-in (`include_prompts`, `include_private`) exigen política y quedan auditados.
- En servidor, el import solo lo hace un `owner` y **nunca** reemplaza settings de seguridad del workspace con los del archivo; un export de otro workspace se rechaza.
- Cifrado del export: AES-256-GCM + `scrypt`, passphrase por `MEMORIUM_EXPORT_PASSPHRASE*`, `--passphrase-file` o `--passphrase-stdin`.

## 6. Sync como copia distribuida (no sustituye al backup)

Git sync (`.memorium-sync/`) y replicación servidor (`sync push/pull`) replican entidades aprobadas, no son un backup completo (no incluyen ajustes, tokens, ledger ni todas las tablas). No sustituyen a `memorium backup`. Ver [sync.md](sync.md).

## 7. Checklist rápida de recuperación

- [ ] Servicio detenido antes de `restore`.
- [ ] Passphrase disponible en gestor de secretos/fichero 0600 (nunca en argv ni en logs).
- [ ] `.mrmbk` **y** `.manifest.json` restaurados juntos.
- [ ] `doctor` y `health` en verde tras el restore (`status=ok`).
- [ ] Backup nuevo creado tras el restore y copiado fuera del host.
- [ ] Audit encadenado verificado (`memorium audit --verify`).
