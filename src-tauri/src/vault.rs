use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct Vault(Mutex<Option<Connection>>);

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
struct CloudBinding {
    url: String,
    user_id: String,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Meta {
    generation: u64,
    legacy_imported: bool,
    binding: Option<CloudBinding>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    id: String,
    note: Option<Value>,
    revision: String,
    base_revision: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct Snapshot {
    #[serde(flatten)]
    meta: Meta,
    records: Vec<Record>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    expected_generation: u64,
    records: Vec<Record>,
    legacy_imported: bool,
    binding: Option<CloudBinding>,
    #[serde(default)]
    reset: bool,
}

#[derive(Serialize)]
pub struct LegacyFile {
    name: String,
    raw: String,
}

type VaultResult<T> = Result<T, Box<dyn std::error::Error + Send + Sync>>;

fn open(path: &Path) -> VaultResult<Connection> {
    let mut connection = Connection::open(path)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    connection.pragma_update(None, "journal_mode", "WAL")?;
    connection.pragma_update(None, "synchronous", "FULL")?;
    let schema: i32 = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if schema > 1 {
        return Err("笔记数据库来自更新版本，请升级应用后再打开".into());
    }
    if schema == 0 {
        let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        tx.execute_batch(
            "CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, payload TEXT NOT NULL) WITHOUT ROWID;
             CREATE TABLE IF NOT EXISTS vault_meta (id INTEGER PRIMARY KEY CHECK (id = 1), payload TEXT NOT NULL);
             PRAGMA user_version = 1;",
        )?;
        tx.execute(
            "INSERT OR IGNORE INTO vault_meta (id, payload) VALUES (1, ?1)",
            [serde_json::to_string(&Meta::default())?],
        )?;
        tx.commit()?;
    }
    Ok(connection)
}

fn read_meta(connection: &Connection) -> VaultResult<Meta> {
    let json: String =
        connection.query_row("SELECT payload FROM vault_meta WHERE id = 1", [], |row| {
            row.get(0)
        })?;
    Ok(serde_json::from_str(&json)?)
}

fn snapshot(connection: &mut Connection) -> VaultResult<Snapshot> {
    let tx = connection.transaction()?;
    let meta = read_meta(&tx)?;
    let records = {
        let mut query = tx.prepare("SELECT payload FROM records ORDER BY id")?;
        let rows = query.query_map([], |row| row.get::<_, String>(0))?;
        let mut result = Vec::new();
        for row in rows {
            result.push(serde_json::from_str(&row?)?);
        }
        result
    };
    tx.commit()?;
    Ok(Snapshot { meta, records })
}

fn apply(connection: &mut Connection, change: Change) -> VaultResult<Option<u64>> {
    let tx = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let old = read_meta(&tx)?;
    if old.generation != change.expected_generation {
        return Ok(None);
    }
    if old.binding.is_some() && old.binding != change.binding && !change.reset {
        return Err("本机笔记已绑定到另一个同步账户".into());
    }
    if change.reset {
        tx.execute("DELETE FROM records", [])?;
    }
    {
        let mut upsert = tx.prepare_cached(
            "INSERT INTO records (id, payload) VALUES (?1, ?2)
             ON CONFLICT (id) DO UPDATE SET payload = excluded.payload",
        )?;
        for record in change.records {
            if record.note.as_ref().is_some_and(|note| {
                note.get("id").and_then(Value::as_str) != Some(record.id.as_str())
            }) {
                return Err("笔记 ID 不一致".into());
            }
            upsert.execute(params![record.id, serde_json::to_string(&record)?])?;
        }
    }
    let meta = Meta {
        generation: old.generation + 1,
        legacy_imported: old.legacy_imported || change.legacy_imported,
        binding: change.binding,
    };
    tx.execute(
        "UPDATE vault_meta SET payload = ?1 WHERE id = 1",
        [serde_json::to_string(&meta)?],
    )?;
    tx.commit()?;
    Ok(Some(meta.generation))
}

fn with_connection<T>(
    app: &AppHandle,
    work: impl FnOnce(&mut Connection) -> VaultResult<T>,
) -> Result<T, String> {
    let vault = app.state::<Vault>();
    let mut connection = vault.0.lock().map_err(|error| error.to_string())?;
    if connection.is_none() {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|error| error.to_string())?;
        fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
        *connection = Some(open(&dir.join("vault.sqlite3")).map_err(|error| error.to_string())?);
    }
    work(connection.as_mut().expect("vault connection initialized"))
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn vault_read(app: AppHandle) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || with_connection(&app, snapshot))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn vault_commit(app: AppHandle, change: Change) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let generation = with_connection(&app, |connection| apply(connection, change))?;
        if let Some(generation) = generation {
            let _ = app.emit("omega-vault-changed", generation);
        }
        Ok(generation.is_some())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn vault_legacy_files(app: AppHandle) -> Result<Vec<LegacyFile>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|error| error.to_string())?
            .join("notes");
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.to_string()),
        };
        let mut files = Vec::new();
        for entry in entries {
            let entry = entry.map_err(|error| error.to_string())?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.to_ascii_lowercase().ends_with(".md")
                && entry
                    .file_type()
                    .map_err(|error| error.to_string())?
                    .is_file()
            {
                let raw =
                    fs::read_to_string(entry.path()).map_err(|error| format!("{name}: {error}"))?;
                files.push(LegacyFile { name, raw });
            }
        }
        files.sort_unstable_by(|a, b| a.name.cmp(&b.name));
        Ok(files)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn change(expected_generation: u64, id: &str, payload: Option<Value>) -> Change {
        Change {
            expected_generation,
            records: vec![Record {
                id: id.into(),
                note: payload,
                revision: "revision".into(),
                base_revision: None,
            }],
            legacy_imported: true,
            binding: None,
            reset: false,
        }
    }

    #[test]
    fn stale_and_invalid_writes_leave_the_transaction_intact() {
        let mut db = open(Path::new(":memory:")).unwrap();
        assert_eq!(
            apply(
                &mut db,
                change(0, "test", Some(json!({ "id": "test", "sortOrder": 4 })))
            )
            .unwrap(),
            Some(1)
        );
        assert_eq!(apply(&mut db, change(0, "test", None)).unwrap(), None);

        let mut invalid = change(1, "test", None);
        invalid.records.push(Record {
            id: "another".into(),
            note: Some(json!({ "id": "wrong" })),
            revision: "bad".into(),
            base_revision: None,
        });
        assert!(apply(&mut db, invalid).is_err());
        let saved = snapshot(&mut db).unwrap();
        assert_eq!(saved.meta.generation, 1);
        assert!(saved.meta.legacy_imported);
        assert_eq!(saved.records[0].note.as_ref().unwrap()["sortOrder"], 4);

        assert_eq!(apply(&mut db, change(1, "test", None)).unwrap(), Some(2));
        assert!(snapshot(&mut db).unwrap().records[0].note.is_none());
    }
}
