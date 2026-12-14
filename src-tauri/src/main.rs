#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use chrono::Utc;
use serde_json::{json, Map, Value};
use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
};
use tauri::{Manager, State};
use unicode_normalization::UnicodeNormalization;
use uuid::Uuid;

const SEED_TEMPLATE: &str = include_str!("../../templates/seed.template.ts");
const LEGACY_SEED_TEMPLATE: &str = r#"const seed = {
  property: {{PROPERTY}},
  roomTypes: {{ROOM_TYPES}},
  rooms: {{ROOMS}},
  roles: {{ROLES}},
  users: {{USERS}},
  guests: {{GUESTS}},
  reservations: {{RESERVATIONS}},
  ratePlans: {{RATE_PLANS}},
  services: {{SERVICES}},
  housekeeping: {{HOUSEKEEPING}},
  taxProfiles: {{TAX_PROFILES}},
  channels: {{CHANNELS}},
  bookingEngine: {{BOOKING_ENGINE}},
} as const;

export default seed;
"#;
const COLLECTIONS: &[&str] = &[
    "roomTypes",
    "rooms",
    "roles",
    "users",
    "guests",
    "reservations",
    "ratePlans",
    "services",
    "housekeeping",
    "taxProfiles",
    "channels",
];
const PLACEHOLDERS: &[(&str, &str)] = &[
    ("PROPERTY", "property"),
    ("ROOM_TYPES", "roomTypes"),
    ("ROOMS", "rooms"),
    ("ROLES", "roles"),
    ("CUSTOM_ROLES", "customRoles"),
    ("USERS", "users"),
    ("USER_ROLES", "userRoles"),
    ("GUESTS", "guests"),
    ("CANCELLATION_POLICIES", "cancellationPolicies"),
    ("RESERVATIONS", "reservations"),
    ("BOOKINGS", "bookings"),
    ("RATE_PLANS", "ratePlans"),
    ("SERVICES", "services"),
    ("HOUSEKEEPING", "housekeeping"),
    ("TAX_PROFILES", "taxProfiles"),
    ("TAX_RULES", "taxRules"),
    ("CHANNELS", "channels"),
    ("BOOKING_ENGINE", "bookingEngine"),
];

struct AppState {
    root: PathBuf,
}

impl AppState {
    fn new(root: PathBuf) -> Self {
        Self { root }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.root.join(name)
    }

    fn ensure(&self) -> Result<(), String> {
        for directory in [
            "data",
            "backups",
            "exports",
            "generated",
            "logs",
            "settings",
            "templates",
        ] {
            fs::create_dir_all(self.path(directory)).map_err(display_error)?;
        }
        let settings_path = self.path("settings/settings.json");
        if !settings_path.exists() {
            write_json(&settings_path, &default_settings())?;
        }
        let template_path = self.path("templates/seed.template.ts");
        if !template_path.exists() {
            atomic_write(&template_path, SEED_TEMPLATE.as_bytes())?;
        } else {
            let existing = fs::read_to_string(&template_path).map_err(display_error)?;
            if existing.trim_end() == LEGACY_SEED_TEMPLATE.trim_end() {
                atomic_write(&template_path, SEED_TEMPLATE.as_bytes())?;
            }
        }
        Ok(())
    }
}

fn display_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn default_settings() -> Value {
    json!({ "haipPath": "", "lastGeneratedAt": null, "lastGeneratedHotel": null })
}

fn read_json(path: &Path) -> Result<Value, String> {
    let text = fs::read_to_string(path).map_err(display_error)?;
    serde_json::from_str(&text).map_err(display_error)
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let mut text = serde_json::to_string_pretty(value).map_err(display_error)?;
    text.push('\n');
    atomic_write(path, text.as_bytes())
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("Dateipfad hat keinen Elternordner.")?;
    fs::create_dir_all(parent).map_err(display_error)?;
    let temporary = parent.join(format!(
        ".{}.{}.tmp",
        Uuid::new_v4(),
        path.file_name().unwrap_or_default().to_string_lossy()
    ));
    let result = (|| {
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(display_error)?;
        file.write_all(bytes).map_err(display_error)?;
        file.sync_all().map_err(display_error)?;
        replace_file(&temporary, path)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

#[cfg(not(windows))]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    fs::rename(source, destination).map_err(display_error)
}

#[cfg(windows)]
fn replace_file(source: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
    };
    let source: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
    let destination: Vec<u16> = destination
        .as_os_str()
        .encode_wide()
        .chain(Some(0))
        .collect();
    let succeeded = unsafe {
        MoveFileExW(
            source.as_ptr(),
            destination.as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if succeeded == 0 {
        Err(std::io::Error::last_os_error().to_string())
    } else {
        Ok(())
    }
}

fn log_action(state: &AppState, action: &str, details: Value) -> Result<(), String> {
    let path = state.path("logs/app.log");
    let mut entry = json!({ "at": Utc::now().to_rfc3339(), "action": action });
    if let (Some(target), Some(extra)) = (entry.as_object_mut(), details.as_object()) {
        target.extend(extra.clone());
    }
    let mut line = serde_json::to_string(&entry).map_err(display_error)?;
    line.push('\n');
    let mut file = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .map_err(display_error)?;
    file.write_all(line.as_bytes()).map_err(display_error)
}

fn stamp() -> String {
    Utc::now().format("%Y%m%d_%H%M%S").to_string()
}

fn hotel_file_slug(hotel: &Value) -> String {
    let property = &hotel["property"];
    let name = format!(
        "{}-{}",
        property["code"].as_str().unwrap_or("hotel"),
        property["name"].as_str().unwrap_or("hotel")
    );
    let normalized: String = name
        .nfkd()
        .filter(|character| !('\u{0300}'..='\u{036f}').contains(character))
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let slug = normalized
        .split('-')
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("-");
    slug.chars()
        .take(60)
        .collect::<String>()
        .trim_end_matches('-')
        .to_string()
}

fn safe_slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn hotel_file(state: &AppState, hotel_slug: &str) -> Result<PathBuf, String> {
    if !safe_slug(hotel_slug) {
        return Err("Ungültige Hotel-ID.".into());
    }
    Ok(state.path(&format!(
        "data/hotel-{}.json",
        hotel_slug.to_ascii_lowercase()
    )))
}

fn list_hotels(state: &AppState) -> Result<Vec<Value>, String> {
    let mut hotels = Vec::new();
    for entry in fs::read_dir(state.path("data")).map_err(display_error)? {
        let entry = entry.map_err(display_error)?;
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with("hotel-") && name.ends_with(".json") {
            hotels.push(read_json(&entry.path())?);
        }
    }
    hotels.sort_by(|a, b| {
        a["property"]["name"]
            .as_str()
            .unwrap_or("")
            .cmp(b["property"]["name"].as_str().unwrap_or(""))
    });
    Ok(hotels)
}

fn find_hotel(state: &AppState, hotel_slug: &str) -> Result<Value, String> {
    list_hotels(state)?
        .into_iter()
        .find(|hotel| hotel_file_slug(hotel) == hotel_slug)
        .ok_or_else(|| "Hotel nicht gefunden.".into())
}

fn settings(state: &AppState) -> Result<Value, String> {
    let mut result = read_json(&state.path("settings/settings.json"))?;
    if let (Some(target), Some(defaults)) = (
        result.as_object_mut(),
        default_settings().as_object().cloned(),
    ) {
        for (key, value) in defaults {
            target.entry(key).or_insert(value);
        }
    }
    Ok(result)
}

fn seed_path(haip_path: &str) -> Result<PathBuf, String> {
    if haip_path.trim().is_empty() {
        return Err("Bitte zuerst den HAIP Installationspfad konfigurieren.".into());
    }
    let root = PathBuf::from(haip_path)
        .canonicalize()
        .map_err(|_| "Der HAIP Installationspfad ist kein vorhandenes Verzeichnis.")?;
    if !root.is_dir() {
        return Err("Der HAIP Installationspfad ist kein vorhandenes Verzeichnis.".into());
    }
    let parent = root
        .join("packages/database/src")
        .canonicalize()
        .map_err(|_| "Das Verzeichnis packages/database/src wurde nicht gefunden.")?;
    if !parent.starts_with(&root) || !parent.is_dir() {
        return Err("Das HAIP Seed-Verzeichnis verweist außerhalb der Installation.".into());
    }
    Ok(parent.join("seed.ts"))
}

fn backup_path(state: &AppState, filename: &str) -> Result<PathBuf, String> {
    if !filename.starts_with("seed_backup_")
        || !filename.ends_with(".ts")
        || filename.contains("..")
        || filename.contains('/')
        || filename.contains('\\')
    {
        return Err("Ungültiger Backup-Dateiname.".into());
    }
    Ok(state.path(&format!("backups/{filename}")))
}

fn create_backup(state: &AppState, source: &Path) -> Result<String, String> {
    let timestamp = stamp();
    let base = format!("seed_backup_{timestamp}.ts");
    let mut filename = base;
    let mut suffix = 1;
    while state.path(&format!("backups/{filename}")).exists() {
        filename = format!("seed_backup_{timestamp}_{suffix}.ts");
        suffix += 1;
    }
    let destination = state.path(&format!("backups/{filename}"));
    let temporary = destination.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = (|| {
        fs::copy(source, &temporary).map_err(display_error)?;
        fs::File::open(&temporary)
            .and_then(|file| file.sync_all())
            .map_err(display_error)?;
        fs::rename(&temporary, &destination).map_err(display_error)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result?;
    Ok(filename)
}

fn copy_alias(object: &mut Map<String, Value>, key: &str, aliases: &[&str]) {
    if object.contains_key(key) {
        return;
    }
    if let Some(value) = aliases.iter().find_map(|alias| object.get(*alias).cloned()) {
        object.insert(key.to_string(), value);
    }
}

fn set_default(object: &mut Map<String, Value>, key: &str, value: Value) {
    object.entry(key).or_insert(value);
}

fn require_text(rows: Option<&Vec<Value>>, key: &str, label: &str, errors: &mut Vec<String>) {
    if let Some(rows) = rows {
        for (index, row) in rows.iter().enumerate() {
            if row[key].as_str().unwrap_or("").trim().is_empty() {
                errors.push(format!("{label} {}: {key} ist erforderlich.", index + 1));
            }
        }
    }
}

fn normalize_hotel(mut value: Value) -> Result<Value, String> {
    if !value.is_object() {
        return Err("Importdaten müssen ein JSON-Objekt enthalten.".into());
    }
    if value.get("property").is_none() {
        let legacy_property = value.get("hotel").cloned().unwrap_or_else(|| json!({}));
        value["property"] = legacy_property;
    }
    if value.get("bookingEngine").is_none() {
        value["bookingEngine"] = value
            .get("booking_engine")
            .cloned()
            .unwrap_or_else(|| json!({}));
    }
    let property = value["property"]
        .as_object_mut()
        .ok_or("Property muss ein Objekt sein.")?;
    if property
        .get("id")
        .and_then(Value::as_str)
        .is_none_or(str::is_empty)
    {
        property.insert("id".into(), json!(Uuid::new_v4().to_string()));
    }
    if property.get("name").is_none() {
        let name = property
            .get("hotelName")
            .cloned()
            .unwrap_or(json!("Importiertes Hotel"));
        property.insert("name".into(), name);
    }
    if property.get("code").is_none() {
        let code = property
            .get("hotelCode")
            .cloned()
            .unwrap_or(json!("IMPORT"));
        property.insert("code".into(), code);
    }
    copy_alias(property, "stars", &["starRating"]);
    copy_alias(property, "roomCount", &["numberOfRooms"]);
    for (key, fallback) in [
        ("description", json!("")),
        ("address", json!("")),
        ("address2", json!("")),
        ("city", json!("")),
        ("state", json!("")),
        ("country", json!("Deutschland")),
        ("postalCode", json!("")),
        ("phone", json!("")),
        ("email", json!("")),
        ("website", json!("")),
        ("language", json!("de-DE")),
        ("currency", json!("EUR")),
        ("timezone", json!("Europe/Berlin")),
        ("stars", json!(0)),
        ("roomCount", json!(0)),
        ("checkIn", json!("15:00")),
        ("checkOut", json!("11:00")),
        ("nightAuditTime", json!("02:00")),
    ] {
        set_default(property, key, fallback);
    }
    for collection in COLLECTIONS {
        if value.get(*collection).is_none() {
            let aliases = match *collection {
                "roomTypes" => &["room_types"][..],
                "ratePlans" => &["rate_plans"][..],
                "taxProfiles" => &["tax_profiles"][..],
                "bookingEngine" => &["booking_engine"][..],
                _ => &[][..],
            };
            let alias_value = aliases.iter().find_map(|alias| value.get(*alias).cloned());
            value[*collection] = alias_value.unwrap_or(json!([]));
        }
        if !value[*collection].is_array() {
            value[*collection] = json!([]);
        }
        if let Some(rows) = value[*collection].as_array_mut() {
            for row in rows.iter_mut() {
                if let Some(object) = row.as_object_mut() {
                    if object
                        .get("id")
                        .and_then(Value::as_str)
                        .is_none_or(str::is_empty)
                    {
                        let id = object
                            .get("uuid")
                            .cloned()
                            .unwrap_or(json!(Uuid::new_v4().to_string()));
                        object.insert("id".into(), id);
                    }
                    match *collection {
                        "roomTypes" => {
                            copy_alias(object, "name", &["typeName", "roomTypeName"]);
                            copy_alias(object, "code", &["shortCode", "abbreviation"]);
                            copy_alias(object, "maxOccupancy", &["maxGuests"]);
                            copy_alias(
                                object,
                                "standardOccupancy",
                                &["defaultOccupancy", "maxGuests"],
                            );
                            copy_alias(object, "amenities", &["features"]);
                            for (key, fallback) in [
                                ("description", json!("")),
                                ("maxOccupancy", json!(2)),
                                ("standardOccupancy", json!(2)),
                                ("bedType", json!("")),
                                ("bedCount", json!(1)),
                                ("size", json!(0)),
                                ("accessible", json!(false)),
                                ("amenities", json!([])),
                                ("sortOrder", json!(0)),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "rooms" => {
                            copy_alias(object, "number", &["roomNumber"]);
                            copy_alias(object, "roomTypeId", &["typeId", "roomType"]);
                            if let Some(legacy_status) =
                                object.get("status").and_then(Value::as_str)
                            {
                                let normalized_status = match legacy_status {
                                    "available" => "vacant_clean",
                                    "maintenance" => "out_of_order",
                                    value => value,
                                };
                                object.insert("status".into(), json!(normalized_status));
                            }
                            for (key, fallback) in [
                                ("building", json!("")),
                                ("floor", json!("")),
                                ("status", json!("vacant_clean")),
                                ("accessible", json!(false)),
                                ("maintenanceNote", json!("")),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "roles" => {
                            copy_alias(object, "name", &["roleName", "code"]);
                            set_default(object, "description", json!(""));
                        }
                        "users" => {
                            if !object.contains_key("name") {
                                let name = [object.get("firstName"), object.get("lastName")]
                                    .into_iter()
                                    .flatten()
                                    .filter_map(Value::as_str)
                                    .collect::<Vec<_>>()
                                    .join(" ");
                                object.insert("name".into(), json!(name));
                            }
                            set_default(object, "status", json!("active"));
                            set_default(object, "role", json!("front_desk"));
                        }
                        "guests" => {
                            copy_alias(object, "firstName", &["name"]);
                            copy_alias(object, "lastName", &["surname"]);
                            if object.get("vipLevel").and_then(Value::as_str) == Some("") {
                                object.insert("vipLevel".into(), json!("none"));
                            }
                            for (key, fallback) in [
                                ("lastName", json!("Import")),
                                ("email", json!("")),
                                ("phone", json!("")),
                                ("vip", json!(false)),
                                ("vipLevel", json!("none")),
                                ("dnr", json!(false)),
                                ("company", json!("")),
                                ("loyaltyNumber", json!("")),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "reservations" => {
                            copy_alias(object, "arrival", &["checkIn", "startDate"]);
                            copy_alias(object, "departure", &["checkOut", "endDate"]);
                            copy_alias(object, "guestId", &["customerId"]);
                            copy_alias(object, "roomId", &["unitId"]);
                            copy_alias(object, "ratePlanId", &["rateId"]);
                            for (key, fallback) in [
                                ("status", json!("confirmed")),
                                ("source", json!("")),
                                ("amount", json!(0)),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "ratePlans" => {
                            copy_alias(object, "baseRate", &["rate", "price"]);
                            copy_alias(object, "code", &["name"]);
                            for (key, fallback) in [
                                ("type", json!("bar")),
                                ("roomTypeId", json!("")),
                                ("baseRate", json!(0)),
                                ("currency", json!("EUR")),
                                ("mealPlan", json!("")),
                                ("policy", json!("")),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "services" => {
                            for (key, fallback) in [
                                ("description", json!("")),
                                ("price", json!(0)),
                                ("currency", json!("EUR")),
                                ("active", json!(true)),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "housekeeping" => {
                            if let Some(task_type) = object.get("taskType").and_then(Value::as_str)
                            {
                                let normalized_type = match task_type.to_ascii_lowercase().as_str()
                                {
                                    "cleaning" | "clean" | "deep cleaning" => {
                                        "deep_clean".to_owned()
                                    }
                                    "maintenance" => "maintenance".to_owned(),
                                    "inspection" => "inspection".to_owned(),
                                    "checkout" => "checkout".to_owned(),
                                    "stayover" => "stayover".to_owned(),
                                    "turndown" => "turndown".to_owned(),
                                    _ => task_type.to_owned(),
                                };
                                object.insert("taskType".into(), json!(normalized_type));
                            }
                            let priority = match object.get("priority").and_then(Value::as_str) {
                                Some("low") => 2,
                                Some("normal") | None => 5,
                                Some("high") => 8,
                                Some("urgent") => 10,
                                Some(_) => 5,
                            };
                            if object.get("priority").and_then(Value::as_u64).is_none() {
                                object.insert("priority".into(), json!(priority));
                            }
                            for (key, fallback) in [
                                ("taskType", json!("checkout")),
                                ("priority", json!(0)),
                                ("status", json!("pending")),
                                ("roomId", json!("")),
                                ("notes", json!("")),
                            ] {
                                set_default(object, key, fallback);
                            }
                        }
                        "taxProfiles" => {
                            for (key, fallback) in [
                                ("type", json!("percentage")),
                                ("jurisdictionCode", json!("")),
                                ("active", json!(true)),
                                ("effectiveFrom", json!("2024-01-01")),
                                ("rates", json!([])),
                            ] {
                                set_default(object, key, fallback);
                            }
                            if let Some(rates) =
                                object.get_mut("rates").and_then(Value::as_array_mut)
                            {
                                for (index, rate) in rates.iter_mut().enumerate() {
                                    if let Some(rate) = rate.as_object_mut() {
                                        for (key, fallback) in [
                                            ("code", json!("")),
                                            ("type", json!("percentage")),
                                            ("appliesToChargeTypes", json!(["room"])),
                                            ("exemptions", json!({})),
                                            ("sortOrder", json!(index)),
                                            ("effectiveFrom", json!("2024-01-01")),
                                        ] {
                                            set_default(rate, key, fallback);
                                        }
                                    }
                                }
                            }
                        }
                        "channels" => {
                            set_default(object, "active", json!(true));
                        }
                        _ => {}
                    }
                }
            }
        }
    }
    let standard_roles = [
        "admin",
        "front_desk",
        "housekeeping",
        "housekeeping_manager",
        "night_auditor",
    ];
    let mut role_names: std::collections::HashSet<String> = value["roles"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|role| role["name"].as_str().map(str::to_string))
        .collect();
    role_names.extend(standard_roles.iter().map(|name| name.to_string()));
    role_names.extend(
        value["users"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|user| user["role"].as_str().map(str::to_string)),
    );
    if let Some(roles) = value["roles"].as_array_mut() {
        for name in role_names {
            if !roles
                .iter()
                .any(|role| role["name"].as_str() == Some(&name))
            {
                roles.push(
                    json!({ "id": Uuid::new_v4().to_string(), "name": name, "description": "" }),
                );
            }
        }
    }
    let engine = value["bookingEngine"]
        .as_object_mut()
        .ok_or("Booking Engine muss ein Objekt sein.")?;
    for (key, fallback) in [
        ("enabled", json!(false)),
        ("primaryColor", json!("#2563eb")),
        ("secondaryColor", json!("#0f172a")),
        ("depositPolicy", json!("")),
        ("autoConfirm", json!(false)),
    ] {
        engine.entry(key).or_insert(fallback);
    }
    Ok(value)
}

fn validate_hotel(hotel: &Value) -> Vec<String> {
    let mut errors = Vec::new();
    let property = &hotel["property"];
    if property["name"].as_str().unwrap_or("").trim().is_empty() {
        errors.push("Hotelname ist erforderlich.".to_string());
    }
    if property["code"].as_str().unwrap_or("").trim().is_empty() {
        errors.push("Hotelcode ist erforderlich.".to_string());
    }
    if let Some(email) = property["email"].as_str() {
        if !email.is_empty() && !valid_email(email) {
            errors.push("Property: E-Mail-Adresse ist ungültig.".into());
        }
    }
    require_text(
        hotel["roomTypes"].as_array(),
        "name",
        "Zimmerkategorie",
        &mut errors,
    );
    require_text(
        hotel["roomTypes"].as_array(),
        "code",
        "Zimmerkategorie",
        &mut errors,
    );
    require_text(hotel["rooms"].as_array(), "number", "Zimmer", &mut errors);
    require_text(hotel["roles"].as_array(), "name", "Rolle", &mut errors);
    require_text(hotel["users"].as_array(), "name", "Benutzer", &mut errors);
    require_text(hotel["users"].as_array(), "email", "Benutzer", &mut errors);
    require_text(hotel["guests"].as_array(), "firstName", "Gast", &mut errors);
    require_text(hotel["guests"].as_array(), "lastName", "Gast", &mut errors);
    require_text(
        hotel["ratePlans"].as_array(),
        "name",
        "Rate Plan",
        &mut errors,
    );
    require_text(
        hotel["ratePlans"].as_array(),
        "code",
        "Rate Plan",
        &mut errors,
    );
    require_text(hotel["services"].as_array(), "name", "Service", &mut errors);
    require_text(
        hotel["reservations"].as_array(),
        "arrival",
        "Reservierung",
        &mut errors,
    );
    require_text(
        hotel["reservations"].as_array(),
        "departure",
        "Reservierung",
        &mut errors,
    );
    let mut ids = std::collections::HashSet::new();
    for key in std::iter::once("property").chain(COLLECTIONS.iter().copied()) {
        let items: Vec<&Value> = if key == "property" {
            vec![&hotel["property"]]
        } else {
            hotel[key]
                .as_array()
                .map(|rows| rows.iter().collect())
                .unwrap_or_default()
        };
        for row in items {
            if let Some(id) = row["id"].as_str() {
                if !ids.insert(id.to_string()) {
                    errors.push(format!("Doppelte ID {id}."));
                }
            }
        }
    }
    let ids_for = |key: &str| -> std::collections::HashSet<&str> {
        hotel[key]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|row| row["id"].as_str())
            .collect()
    };
    let room_types = ids_for("roomTypes");
    let rooms = ids_for("rooms");
    let guests = ids_for("guests");
    let rates = ids_for("ratePlans");
    let rate_plans = hotel["ratePlans"].as_array().cloned().unwrap_or_default();
    let role_names: std::collections::HashSet<&str> = hotel["roles"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|role| role["name"].as_str())
        .collect();
    for (index, user) in hotel["users"].as_array().into_iter().flatten().enumerate() {
        let email = user["email"].as_str().unwrap_or("");
        if !valid_email(email) {
            errors.push(format!(
                "Benutzer {}: E-Mail-Adresse ist ungültig.",
                index + 1
            ));
        }
        if !["active", "inactive"].contains(&user["status"].as_str().unwrap_or("")) {
            errors.push(format!("Benutzer {}: ungültiger Status.", index + 1));
        }
        if !role_names.contains(user["role"].as_str().unwrap_or("")) {
            errors.push(format!("Benutzer {}: Rolle nicht gefunden.", index + 1));
        }
    }
    for (index, guest) in hotel["guests"].as_array().into_iter().flatten().enumerate() {
        let email = guest["email"].as_str().unwrap_or("");
        if !email.is_empty() && !valid_email(email) {
            errors.push(format!("Gast {}: E-Mail-Adresse ist ungültig.", index + 1));
        }
    }
    for (index, room) in hotel["rooms"].as_array().into_iter().flatten().enumerate() {
        if !room_types.contains(room["roomTypeId"].as_str().unwrap_or("")) {
            errors.push(format!(
                "Zimmer {}: Zimmerkategorie nicht gefunden.",
                index + 1
            ));
        }
        if ![
            "vacant_clean",
            "vacant_dirty",
            "clean",
            "inspected",
            "guest_ready",
            "occupied",
            "out_of_order",
            "out_of_service",
        ]
        .contains(&room["status"].as_str().unwrap_or(""))
        {
            errors.push(format!("Zimmer {}: ungültiger HAIP-Status.", index + 1));
        }
    }
    for (index, task) in hotel["housekeeping"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        if !task["roomId"].as_str().unwrap_or("").is_empty()
            && !rooms.contains(task["roomId"].as_str().unwrap_or(""))
        {
            errors.push(format!(
                "Housekeeping-Aufgabe {}: Zimmer nicht gefunden.",
                index + 1
            ));
        }
    }
    for (index, rate_plan) in rate_plans.iter().enumerate() {
        if !room_types.contains(rate_plan["roomTypeId"].as_str().unwrap_or("")) {
            errors.push(format!(
                "Rate Plan {}: Zimmertyp nicht gefunden.",
                index + 1
            ));
        }
    }
    for (index, task) in hotel["housekeeping"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        if ![
            "checkout",
            "stayover",
            "deep_clean",
            "inspection",
            "turndown",
            "maintenance",
        ]
        .contains(&task["taskType"].as_str().unwrap_or(""))
        {
            errors.push(format!(
                "Housekeeping-Aufgabe {}: ungültiger Aufgabentyp.",
                index + 1
            ));
        }
        if ![
            "pending",
            "assigned",
            "in_progress",
            "completed",
            "inspected",
            "skipped",
        ]
        .contains(&task["status"].as_str().unwrap_or(""))
        {
            errors.push(format!(
                "Housekeeping-Aufgabe {}: ungültiger Status.",
                index + 1
            ));
        }
    }
    for (index, reservation) in hotel["reservations"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let label = format!("Reservierung {}", index + 1);
        if !guests.contains(reservation["guestId"].as_str().unwrap_or("")) {
            errors.push(format!("{label}: Gast nicht gefunden."));
        }
        if !rooms.contains(reservation["roomId"].as_str().unwrap_or("")) {
            errors.push(format!("{label}: Zimmer nicht gefunden."));
        }
        if !room_types.contains(reservation["roomTypeId"].as_str().unwrap_or("")) {
            errors.push(format!("{label}: Zimmerkategorie nicht gefunden."));
        }
        if !rates.contains(reservation["ratePlanId"].as_str().unwrap_or("")) {
            errors.push(format!("{label}: Rate Plan nicht gefunden."));
        }
        if let Some(rate_plan) = rate_plans
            .iter()
            .find(|rate_plan| rate_plan["id"].as_str() == reservation["ratePlanId"].as_str())
        {
            if rate_plan["roomTypeId"] != reservation["roomTypeId"] {
                errors.push(format!(
                    "{label}: Zimmerkategorie passt nicht zum Rate Plan."
                ));
            }
        }
        if let Some(room) = hotel["rooms"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|room| room["id"].as_str() == reservation["roomId"].as_str())
        {
            if room["roomTypeId"] != reservation["roomTypeId"] {
                errors.push(format!(
                    "{label}: Zimmer und Zimmerkategorie stimmen nicht überein."
                ));
            }
        }
        if ![
            "pending",
            "confirmed",
            "assigned",
            "checked_in",
            "stayover",
            "due_out",
            "checked_out",
            "no_show",
            "cancelled",
        ]
        .contains(&reservation["status"].as_str().unwrap_or(""))
        {
            errors.push(format!("{label}: ungültiger Reservierungsstatus."));
        }
        if reservation["arrival"].as_str().unwrap_or("")
            >= reservation["departure"].as_str().unwrap_or("")
        {
            errors.push(format!("{label}: Abreise muss nach der Anreise liegen."));
        }
    }
    errors
}

fn valid_email(email: &str) -> bool {
    let mut parts = email.split('@');
    let local = parts.next().unwrap_or("");
    let domain = parts.next().unwrap_or("");
    !local.is_empty()
        && !domain.is_empty()
        && domain.contains('.')
        && !domain.starts_with('.')
        && !domain.ends_with('.')
        && parts.next().is_none()
}

fn stable_id(kind: &str, id: &str) -> String {
    Uuid::new_v5(
        &Uuid::NAMESPACE_URL,
        format!("haip-seed-builder:{kind}:{id}").as_bytes(),
    )
    .to_string()
}

fn value_text<'a>(value: &'a Value, key: &str, fallback: &'a str) -> &'a str {
    value[key].as_str().unwrap_or(fallback)
}

fn decimal(value: &Value, key: &str) -> String {
    let amount = value[key]
        .as_f64()
        .or_else(|| value[key].as_str().and_then(|text| text.parse().ok()))
        .unwrap_or(0.0);
    format!("{amount:.2}")
}

fn haip_country_code(country: &str) -> String {
    match country.trim().to_ascii_lowercase().as_str() {
        "de" | "germany" | "deutschland" => "DE".into(),
        "us" | "united states" | "usa" => "US".into(),
        "gb" | "united kingdom" => "GB".into(),
        "fr" | "france" => "FR".into(),
        "es" | "spain" | "espana" | "españa" => "ES".into(),
        "it" | "italy" | "italia" => "IT".into(),
        "nl" | "netherlands" | "nederland" => "NL".into(),
        value if value.len() == 2 => value.to_ascii_uppercase(),
        value => value.to_owned(),
    }
}

fn build_seed_data(hotel: &Value) -> Result<Value, String> {
    let property_id = value_text(&hotel["property"], "id", "");
    let property = &hotel["property"];
    let property_row = json!({
        "id": property_id,
        "name": property["name"],
        "code": property["code"],
        "description": property["description"],
        "addressLine1": property["address"],
        "addressLine2": property["address2"],
        "city": property["city"],
        "stateProvince": property["state"],
        "postalCode": property["postalCode"],
        "countryCode": haip_country_code(value_text(property, "country", "")),
        "timezone": property["timezone"],
        "currencyCode": property["currency"],
        "defaultLanguage": value_text(property, "language", "en").split('-').next().unwrap_or("en"),
        "starRating": property["stars"],
        "totalRooms": property["roomCount"],
        "phone": property["phone"],
        "email": property["email"],
        "website": property["website"],
        "checkInTime": property["checkIn"],
        "checkOutTime": property["checkOut"],
        "nightAuditTime": property["nightAuditTime"],
        "overbookingPercentage": 0,
        "settings": {},
    });

    let room_types: Vec<Value> = hotel["roomTypes"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "name": row["name"],
                "code": row["code"],
                "description": row["description"],
                "maxOccupancy": row["maxOccupancy"],
                "defaultOccupancy": row["standardOccupancy"],
                "bedType": row["bedType"],
                "bedCount": row["bedCount"],
                "squareMeters": row["size"],
                "isAccessible": row["accessible"],
                "amenities": row["amenities"],
                "sortOrder": row["sortOrder"],
            })
        })
        .collect();

    let roles: Vec<Value> = hotel["roles"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": row["id"],
                "key": row["name"],
                "name": row["name"],
                "description": row["description"],
            })
        })
        .collect();
    let standard_role_keys = [
        "admin",
        "front_desk",
        "housekeeping",
        "housekeeping_manager",
        "night_auditor",
    ];
    let custom_roles: Vec<Value> = roles
        .iter()
        .filter(|row| !standard_role_keys.contains(&row["key"].as_str().unwrap_or_default()))
        .map(|row| {
            json!({
                "id": row["id"],
                "key": row["key"],
                "name": row["name"],
                "description": row["description"],
            })
        })
        .collect();

    let users: Vec<Value> = hotel["users"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "keycloakSub": null,
                "email": row["email"],
                "name": row["name"],
                "status": row["status"],
            })
        })
        .collect();
    let user_roles: Vec<Value> = hotel["users"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "propertyId": property_id,
                "userId": row["id"],
                "roleKey": row["role"],
            })
        })
        .collect();

    let rooms: Vec<Value> = hotel["rooms"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "roomTypeId": row["roomTypeId"],
                "number": row["number"],
                "floor": row["floor"],
                "building": row["building"],
                "status": row["status"],
                "isAccessible": row["accessible"],
                "maintenanceNotes": if row["maintenanceNote"].as_str().unwrap_or("").is_empty() {
                    Value::Null
                } else {
                    row["maintenanceNote"].clone()
                },
            })
        })
        .collect();

    let mut cancellation_policies = Vec::new();
    let mut rate_plans = Vec::new();
    for (index, row) in hotel["ratePlans"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
    {
        let policy_id = stable_id("cancellation-policy", value_text(row, "id", ""));
        let policy = value_text(row, "policy", "");
        cancellation_policies.push(json!({
            "id": policy_id,
            "propertyId": property_id,
            "name": format!("{} policy", value_text(row, "name", "Rate")),
            "code": format!("RP-POL-{}", index + 1),
            "description": policy,
            "freeCancelHoursBeforeArrival": 24,
            "penaltyType": "first_night",
            "depositHandling": "refund_if_refundable",
            "isActive": true,
        }));
        let type_key = value_text(row, "type", "bar");
        let meal_plan = value_text(row, "mealPlan", "room_only");
        rate_plans.push(json!({
            "id": row["id"],
            "propertyId": property_id,
            "roomTypeId": row["roomTypeId"],
            "name": row["name"],
            "code": row["code"],
            "type": if type_key == "promotional" { "promotional" } else { "bar" },
            "baseAmount": decimal(row, "baseRate"),
            "currencyCode": row["currency"],
            "mealPlan": match meal_plan {
                "room_only" | "breakfast" | "half_board" | "full_board" => meal_plan,
                _ => "room_only",
            },
            "cancellationPolicyId": policy_id,
            "sortOrder": index + 1,
        }));
    }

    let services: Vec<Value> = hotel["services"]
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .map(|(index, row)| {
            let id_suffix: String = value_text(row, "id", "")
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .take(12)
                .flat_map(char::to_uppercase)
                .collect();
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "code": if id_suffix.is_empty() { format!("SERVICE{}", index + 1) } else { format!("SVC-{id_suffix}") },
                "name": row["name"],
                "description": row["description"],
                "chargeType": "fee",
                "price": decimal(row, "price"),
                "currencyCode": row["currency"],
                "postingRule": "once",
                "sellChannels": ["front_desk"],
                "isActive": row["active"],
                "sortOrder": index + 1,
            })
        })
        .collect();

    let guests: Vec<Value> = hotel["guests"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            let vip = value_text(row, "vipLevel", "none");
            json!({
                "id": row["id"],
                "firstName": row["firstName"],
                "lastName": row["lastName"],
                "email": row["email"],
                "phone": row["phone"],
                "vipLevel": match vip {
                    "none" | "silver" | "gold" | "platinum" | "diamond" => vip,
                    _ if row["vip"].as_bool().unwrap_or(false) => "silver",
                    _ => "none",
                },
                "companyName": row["company"],
                "loyaltyNumber": row["loyaltyNumber"],
                "isDnr": row["dnr"],
                "dnrReason": null,
                "nationality": null,
                "gdprConsentMarketing": false,
            })
        })
        .collect();

    let mut bookings = Vec::new();
    let mut reservations = Vec::new();
    for row in hotel["reservations"].as_array().into_iter().flatten() {
        let reservation_id = value_text(row, "id", "");
        let booking_id = stable_id("booking", reservation_id);
        let source = match value_text(row, "source", "") {
            "ota" => "ota",
            "gds" => "gds",
            "phone" => "phone",
            "walk_in" => "walk_in",
            "agent" => "agent",
            "group" => "group",
            "corporate" => "corporate",
            _ => "direct",
        };
        let arrival = value_text(row, "arrival", "");
        let departure = value_text(row, "departure", "");
        let arrival_date =
            chrono::NaiveDate::parse_from_str(arrival, "%Y-%m-%d").map_err(|error| {
                format!("Reservierung {reservation_id}: ungültiges Anreisedatum: {error}")
            })?;
        let departure_date =
            chrono::NaiveDate::parse_from_str(departure, "%Y-%m-%d").map_err(|error| {
                format!("Reservierung {reservation_id}: ungültiges Abreisedatum: {error}")
            })?;
        let nights = (departure_date - arrival_date).num_days();
        let status = value_text(row, "status", "confirmed");
        let checked_in = ["checked_in", "stayover", "due_out", "checked_out"].contains(&status);
        let confirmation = format!(
            "{}-{}",
            value_text(property, "code", "HOTEL"),
            reservation_id
                .chars()
                .filter(char::is_ascii_alphanumeric)
                .collect::<String>()
                .to_ascii_uppercase()
        );
        bookings.push(json!({
            "id": booking_id,
            "propertyId": property_id,
            "guestId": row["guestId"],
            "confirmationNumber": confirmation,
            "source": source,
            "channelCode": if source == "ota" { json!("booking_com") } else { Value::Null },
        }));
        reservations.push(json!({
            "id": reservation_id,
            "propertyId": property_id,
            "bookingId": booking_id,
            "guestId": row["guestId"],
            "arrivalDate": arrival,
            "departureDate": departure,
            "nights": nights,
            "roomTypeId": row["roomTypeId"],
            "roomId": row["roomId"],
            "status": status,
            "ratePlanId": row["ratePlanId"],
            "totalAmount": decimal(row, "amount"),
            "currencyCode": property["currency"],
            "adults": 1,
            "children": 0,
            "checkedIn": checked_in,
            "checkedOut": status == "checked_out",
            "cancelled": status == "cancelled",
        }));
    }

    let housekeeping: Vec<Value> = hotel["housekeeping"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "roomId": if row["roomId"].as_str().unwrap_or("").is_empty() {
                    Value::Null
                } else {
                    row["roomId"].clone()
                },
                "type": row["taskType"],
                "status": row["status"],
                "priority": row["priority"],
                "maintenanceNotes": if row["taskType"] == "maintenance" {
                    row["notes"].clone()
                } else {
                    Value::Null
                },
            })
        })
        .collect();

    let channels: Vec<Value> = hotel["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|row| {
            let code = value_text(row, "code", "channel").to_ascii_lowercase();
            let adapter = if ["booking_com", "expedia"].contains(&code.as_str()) {
                code.clone()
            } else {
                "mock".into()
            };
            json!({
                "id": row["id"],
                "propertyId": property_id,
                "channelCode": code,
                "channelName": row["name"],
                "adapterType": adapter,
                "status": if row["active"].as_bool().unwrap_or(false) { "active" } else { "pending_setup" },
                "syncDirection": "push",
                "config": {},
                "ratePlanMapping": [],
                "roomTypeMapping": [],
            })
        })
        .collect();

    let mut tax_profiles = Vec::new();
    let mut tax_rules = Vec::new();
    for profile in hotel["taxProfiles"].as_array().into_iter().flatten() {
        let profile_id = value_text(profile, "id", "");
        let jurisdiction = value_text(profile, "jurisdictionCode", "");
        let jurisdiction = if jurisdiction.is_empty() {
            haip_country_code(value_text(profile, "country", ""))
        } else {
            jurisdiction.to_owned()
        };
        tax_profiles.push(json!({
            "id": profile_id,
            "propertyId": property_id,
            "name": profile["name"],
            "jurisdictionCode": jurisdiction,
            "isActive": profile["active"],
            "effectiveFrom": profile["effectiveFrom"],
        }));
        for (index, rule) in profile["rates"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let source_code = rule["code"]
                .as_str()
                .filter(|code| !code.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| (index + 1).to_string());
            let rule_id = stable_id("tax-rule", &format!("{profile_id}:{source_code}"));
            let mut code = value_text(rule, "code", "").to_ascii_uppercase();
            if code.is_empty() {
                code = format!(
                    "TAX-{}-{}",
                    profile_id.chars().take(6).collect::<String>(),
                    index + 1
                );
            }
            let rate = rule["rate"]
                .as_f64()
                .or_else(|| rule["rate"].as_str().and_then(|text| text.parse().ok()))
                .unwrap_or(0.0);
            tax_rules.push(json!({
                "id": rule_id,
                "taxProfileId": profile_id,
                "name": rule["name"],
                "code": code,
                "type": rule["type"],
                "rate": format!("{rate:.4}"),
                "appliesToChargeTypes": rule["appliesToChargeTypes"],
                "exemptions": rule["exemptions"],
                "sortOrder": rule["sortOrder"],
                "effectiveFrom": rule["effectiveFrom"],
            }));
        }
    }

    let engine = &hotel["bookingEngine"];
    let data = json!({
        "property": property_row,
        "roomTypes": room_types,
        "rooms": rooms,
        "roles": roles,
        "customRoles": custom_roles,
        "users": users,
        "userRoles": user_roles,
        "guests": guests,
        "reservations": reservations,
        "bookings": bookings,
        "ratePlans": rate_plans,
        "cancellationPolicies": cancellation_policies,
        "services": services,
        "housekeeping": housekeeping,
        "taxProfiles": tax_profiles,
        "taxRules": tax_rules,
        "channels": channels,
        "bookingEngine": {
            "isEnabled": engine["enabled"],
            "displayName": property["name"],
            "primaryColor": engine["primaryColor"],
            "accentColor": engine["secondaryColor"],
            "depositPolicy": match value_text(engine, "depositPolicy", "") {
                "" | "none" => json!({ "type": "none", "refundable": false }),
                value => json!({ "type": value, "refundable": true }),
            },
            "autoConfirm": engine["autoConfirm"],
            "sellableRoomTypeIds": hotel["roomTypes"].as_array().cloned().unwrap_or_default()
                .iter().filter_map(|row| row["id"].as_str()).collect::<Vec<_>>(),
            "sellableRatePlanIds": hotel["ratePlans"].as_array().cloned().unwrap_or_default()
                .iter().filter_map(|row| row["id"].as_str()).collect::<Vec<_>>(),
        }
    });
    Ok(data)
}

fn render_seed(hotel: &Value, template: &str) -> Result<String, String> {
    let seed_data = build_seed_data(hotel)?;
    let mut source = template.to_string();
    for (token, key) in PLACEHOLDERS {
        let value = seed_data
            .get(*key)
            .ok_or_else(|| format!("Hotel-Abschnitt {key} fehlt."))?;
        let serialized = serde_json::to_string_pretty(value).map_err(display_error)?;
        source = source.replace(&format!("{{{{{token}}}}}"), &serialized);
    }
    if source.contains("{{") || source.contains("}}") {
        return Err("Nicht alle Seed-Template-Platzhalter wurden ersetzt.".into());
    }
    let mut parser = tree_sitter::Parser::new();
    parser
        .set_language(&tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into())
        .map_err(display_error)?;
    let syntax = parser
        .parse(&source, None)
        .ok_or("TypeScript-Datei konnte nicht analysiert werden.")?;
    if let Some(node) = syntax_error(syntax.root_node()) {
        return Err(format!(
            "Seed-Template erzeugt ungültigen TypeScript-Code in Zeile {}.",
            node.start_position().row + 1
        ));
    }
    Ok(source)
}

fn syntax_error<'tree>(node: tree_sitter::Node<'tree>) -> Option<tree_sitter::Node<'tree>> {
    if node.is_error() || node.is_missing() {
        return Some(node);
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if child.has_error() {
            return syntax_error(child);
        }
    }
    None
}

fn parse_typescript(source: &str) -> Result<tree_sitter::Tree, String> {
    let mut parser = tree_sitter::Parser::new();
    parser
        .set_language(&tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into())
        .map_err(display_error)?;
    parser
        .parse(source, None)
        .ok_or_else(|| "TypeScript-Datei konnte nicht analysiert werden.".into())
}

fn node_at_start<'tree>(
    node: tree_sitter::Node<'tree>,
    position: usize,
) -> Option<tree_sitter::Node<'tree>> {
    if node.start_byte() == position && node.kind() != "program" {
        return Some(node);
    }
    if position < node.start_byte() || position >= node.end_byte() {
        return None;
    }
    let mut cursor = node.walk();
    for child in node.children(&mut cursor) {
        if let Some(found) = node_at_start(child, position) {
            return Some(found);
        }
    }
    None
}

fn static_key(node: tree_sitter::Node<'_>, source: &str) -> Option<String> {
    let text = node.utf8_text(source.as_bytes()).ok()?.trim();
    if node.kind() == "string" {
        json5::from_str::<String>(text).ok()
    } else {
        Some(text.to_owned())
    }
}

fn static_literal(node: tree_sitter::Node<'_>, source: &str) -> Option<Value> {
    let text = node.utf8_text(source.as_bytes()).ok()?.trim();
    match node.kind() {
        "string" => json5::from_str(text).ok(),
        "template_string" if !text.contains("${") => Some(json!(text.trim_matches('`').to_owned())),
        "number" => {
            if let Ok(value) = text.parse::<i64>() {
                Some(json!(value))
            } else {
                text.parse::<f64>()
                    .ok()
                    .and_then(serde_json::Number::from_f64)
                    .map(Value::Number)
            }
        }
        "true" => Some(Value::Bool(true)),
        "false" => Some(Value::Bool(false)),
        "null" => Some(Value::Null),
        "unary_expression" if text.starts_with('-') => text
            .parse::<f64>()
            .ok()
            .and_then(serde_json::Number::from_f64)
            .map(Value::Number),
        "parenthesized_expression" | "as_expression" | "satisfies_expression" => {
            let mut cursor = node.walk();
            let value = node
                .named_children(&mut cursor)
                .find_map(|child| static_literal(child, source));
            value
        }
        "array" => {
            let mut values = Vec::new();
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                if child.kind() == "comment" {
                    continue;
                }
                if let Some(value) = static_literal(child, source) {
                    values.push(value);
                }
            }
            Some(Value::Array(values))
        }
        "object" => {
            let mut values = Map::new();
            let mut cursor = node.walk();
            for child in node.named_children(&mut cursor) {
                if child.kind() != "pair" {
                    continue;
                }
                let key_node = child
                    .child_by_field_name("key")
                    .or_else(|| child.named_child(0))?;
                let value_node = child
                    .child_by_field_name("value")
                    .or_else(|| child.named_child(1))?;
                let Some(key) = static_key(key_node, source) else {
                    continue;
                };
                if let Some(value) = static_literal(value_node, source) {
                    values.insert(key, value);
                }
            }
            Some(Value::Object(values))
        }
        _ => None,
    }
}

fn literal_node_after<'tree>(
    source: &str,
    root: tree_sitter::Node<'tree>,
    start: usize,
) -> Option<tree_sitter::Node<'tree>> {
    let remainder = source.get(start..)?;
    let offset = remainder.len() - remainder.trim_start().len();
    let position = start + offset;
    node_at_start(root, position)
}

fn direct_table_groups(source: &str, root: tree_sitter::Node<'_>, table: &str) -> Vec<Vec<Value>> {
    let marker = format!("schema.{table}).values(");
    let mut groups = Vec::new();
    let mut offset = 0;
    while let Some(found) = source[offset..].find(&marker) {
        let value_start = offset + found + marker.len();
        if let Some(node) = literal_node_after(source, root, value_start) {
            if let Some(value) = static_literal(node, source) {
                let rows = match value {
                    Value::Array(rows) => rows,
                    Value::Object(row) => vec![Value::Object(row)],
                    _ => Vec::new(),
                };
                if !rows.is_empty() {
                    groups.push(rows);
                }
            }
        }
        offset = value_start;
    }
    groups
}

fn table_node_groups<'tree>(
    source: &str,
    root: tree_sitter::Node<'tree>,
    table: &str,
) -> Vec<Vec<tree_sitter::Node<'tree>>> {
    let marker = format!("schema.{table}).values(");
    let mut groups = Vec::new();
    let mut offset = 0;
    while let Some(found) = source[offset..].find(&marker) {
        let value_start = offset + found + marker.len();
        if let Some(node) = literal_node_after(source, root, value_start) {
            let mut rows = Vec::new();
            if node.kind() == "array" {
                let mut cursor = node.walk();
                rows.extend(
                    node.named_children(&mut cursor)
                        .filter(|child| child.kind() == "object"),
                );
            } else if node.kind() == "object" {
                rows.push(node);
            }
            if !rows.is_empty() {
                groups.push(rows);
            }
        }
        offset = value_start;
    }
    groups
}

fn declared_literal<'tree>(
    source: &str,
    root: tree_sitter::Node<'tree>,
    name: &str,
) -> Option<tree_sitter::Node<'tree>> {
    let start = source.find(&format!("const {name}"))?;
    let equals = source[start..].find('=')? + start + 1;
    literal_node_after(source, root, equals)
}

fn object_entry<'tree>(
    node: tree_sitter::Node<'tree>,
    source: &str,
    key: &str,
) -> Option<tree_sitter::Node<'tree>> {
    let mut cursor = node.walk();
    for pair in node
        .named_children(&mut cursor)
        .filter(|child| child.kind() == "pair")
    {
        let key_node = pair
            .child_by_field_name("key")
            .or_else(|| pair.named_child(0))?;
        if static_key(key_node, source).as_deref() == Some(key) {
            return pair
                .child_by_field_name("value")
                .or_else(|| pair.named_child(1));
        }
    }
    None
}

fn object_keys(node: tree_sitter::Node<'_>, source: &str) -> Vec<String> {
    let mut cursor = node.walk();
    node.named_children(&mut cursor)
        .filter(|child| child.kind() == "pair")
        .filter_map(|pair| {
            let key = pair
                .child_by_field_name("key")
                .or_else(|| pair.named_child(0))?;
            static_key(key, source)
        })
        .collect()
}

fn member_reference_key(
    node: tree_sitter::Node<'_>,
    source: &str,
    field: &str,
    prefix: &str,
) -> Option<String> {
    let expression = object_entry(node, source, field)?;
    let text = expression.utf8_text(source.as_bytes()).ok()?.trim();
    text.strip_prefix(&format!("{prefix}.")).map(str::to_owned)
}

fn extract_haip_static_seed(source: &str) -> Result<Value, String> {
    let tree = parse_typescript(source)?;
    let root = tree.root_node();
    let mut property_source = direct_table_groups(source, root, "properties")
        .into_iter()
        .flatten()
        .next()
        .ok_or("Keine statische Property-Zeile in der HAIP-Seed gefunden.")?;
    let property_id = Uuid::new_v4().to_string();
    property_source["id"] = json!(property_id);
    if property_source["code"].is_null() {
        let code = source
            .find("const PROPERTY_CODE")
            .and_then(|start| {
                let equals = source[start..].find('=')? + start + 1;
                let node = literal_node_after(source, root, equals)?;
                static_literal(node, source)
            })
            .and_then(|value| value.as_str().map(str::to_owned))
            .unwrap_or_else(|| "IMPORT".into());
        property_source["code"] = json!(code);
    }
    property_source["address"] = json!(property_source["addressLine1"].as_str().unwrap_or(""));
    property_source["address2"] = json!(property_source["addressLine2"].as_str().unwrap_or(""));
    property_source["state"] = json!(property_source["stateProvince"].as_str().unwrap_or(""));
    property_source["country"] = json!(property_source["countryCode"].as_str().unwrap_or(""));
    property_source["currency"] = json!(property_source["currencyCode"].as_str().unwrap_or("EUR"));
    property_source["language"] =
        json!(property_source["defaultLanguage"].as_str().unwrap_or("en"));
    property_source["stars"] = json!(property_source["starRating"].as_u64().unwrap_or(0));
    property_source["roomCount"] = json!(property_source["totalRooms"].as_u64().unwrap_or(0));
    property_source["checkIn"] = json!(property_source["checkInTime"].as_str().unwrap_or("15:00"));
    property_source["checkOut"] =
        json!(property_source["checkOutTime"].as_str().unwrap_or("11:00"));

    let room_type_source_rows: Vec<Value> = direct_table_groups(source, root, "roomTypes")
        .into_iter()
        .flatten()
        .collect();
    let room_type_keys = declared_literal(source, root, "roomTypeIds")
        .map(|node| object_keys(node, source))
        .unwrap_or_default();
    let room_types: Vec<Value> = room_type_source_rows
        .iter()
        .cloned()
        .map(|mut row| {
            row["id"] = json!(Uuid::new_v4().to_string());
            row["propertyId"] = json!(property_id);
            row["standardOccupancy"] = row["defaultOccupancy"].clone();
            row["size"] = row["squareMeters"].clone();
            row["accessible"] = row["isAccessible"].clone();
            row
        })
        .collect();
    let room_type_ids: HashMap<String, String> = room_type_keys
        .iter()
        .zip(room_types.iter())
        .filter_map(|(key, row)| row["id"].as_str().map(|id| (key.clone(), id.to_owned())))
        .collect();

    let room_defs: Vec<Value> = declared_literal(source, root, "roomDefs")
        .and_then(|node| static_literal(node, source))
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    let mut room_ids = HashMap::new();
    let rooms: Vec<Value> = room_defs
        .into_iter()
        .filter_map(|row| {
            let id = Uuid::new_v4().to_string();
            let number = value_text(&row, "number", "").to_owned();
            let room_type_id = room_type_ids.get(value_text(&row, "typeKey", ""))?.clone();
            room_ids.insert(number.clone(), id.clone());
            Some(json!({
                "id": id,
                "number": number,
                "floor": row["floor"].as_str().unwrap_or(""),
                "building": "Main",
                "roomTypeId": room_type_id,
                "status": row["status"],
                "accessible": row["accessible"].as_bool().unwrap_or(false),
                "maintenanceNote": "",
            }))
        })
        .collect();

    let user_defs: Vec<Value> = declared_literal(source, root, "userDefs")
        .and_then(|node| static_literal(node, source))
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    let users: Vec<Value> = user_defs
        .into_iter()
        .map(|row| {
            json!({
                "id": Uuid::new_v4().to_string(),
                "name": row["name"],
                "email": row["email"],
                "role": row["roleKey"],
                "status": "active",
            })
        })
        .collect();

    let guest_defs: Vec<Value> = declared_literal(source, root, "guestDefs")
        .and_then(|node| static_literal(node, source))
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    let guests: Vec<Value> = guest_defs
        .into_iter()
        .map(|row| {
            let vip_level = value_text(&row, "vip", "none");
            json!({
                "id": Uuid::new_v4().to_string(),
                "firstName": row["first"],
                "lastName": row["last"],
                "email": row["email"].as_str().unwrap_or(""),
                "phone": row["phone"].as_str().unwrap_or(""),
                "vip": vip_level != "none",
                "vipLevel": vip_level,
                "dnr": row["isDnr"].as_bool().unwrap_or(false),
                "company": row["company"].as_str().unwrap_or(""),
                "loyaltyNumber": row["loyalty"].as_str().unwrap_or(""),
            })
        })
        .collect();

    let rate_plan_keys = declared_literal(source, root, "rpIds")
        .map(|node| object_keys(node, source))
        .unwrap_or_default();
    let cancellation_keys = declared_literal(source, root, "policyIds")
        .map(|node| object_keys(node, source))
        .unwrap_or_default();
    let cancellation_rows: Vec<Value> = direct_table_groups(source, root, "cancellationPolicies")
        .into_iter()
        .flatten()
        .collect();
    let cancellation_by_key: HashMap<String, String> = cancellation_keys
        .iter()
        .zip(cancellation_rows.iter())
        .filter_map(|(key, row)| {
            row["description"]
                .as_str()
                .map(|description| (key.clone(), description.to_owned()))
        })
        .collect();
    let rate_plan_nodes: Vec<tree_sitter::Node<'_>> = table_node_groups(source, root, "ratePlans")
        .into_iter()
        .flatten()
        .collect();
    let rate_plans: Vec<Value> = rate_plan_nodes
        .iter()
        .enumerate()
        .filter_map(|(index, node)| {
            let mut row = static_literal(*node, source)?;
            let room_type_key = member_reference_key(*node, source, "roomTypeId", "roomTypeIds")?;
            let room_type_id = room_type_ids.get(&room_type_key)?.clone();
            let policy_key =
                member_reference_key(*node, source, "cancellationPolicyId", "policyIds")
                    .unwrap_or_default();
            row["id"] = json!(Uuid::new_v4().to_string());
            row["roomTypeId"] = json!(room_type_id);
            row["type"] = row["type"].clone();
            row["baseRate"] = row["baseAmount"].clone();
            row["currency"] = row["currencyCode"].clone();
            row["mealPlan"] = row["mealPlan"].clone();
            row["policy"] = json!(cancellation_by_key
                .get(&policy_key)
                .cloned()
                .unwrap_or_default());
            row["sortOrder"] = json!(index + 1);
            Some(row)
        })
        .collect();
    let rate_plan_ids: HashMap<String, String> = rate_plan_keys
        .iter()
        .zip(rate_plans.iter())
        .filter_map(|(key, row)| row["id"].as_str().map(|id| (key.clone(), id.to_owned())))
        .collect();

    let reservation_defs: Vec<Value> = declared_literal(source, root, "resDefs")
        .and_then(|node| static_literal(node, source))
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    let guest_ids: Vec<String> = guests
        .iter()
        .filter_map(|guest| guest["id"].as_str().map(str::to_owned))
        .collect();
    let today = Utc::now().date_naive();
    let reservations: Vec<Value> = reservation_defs
        .into_iter()
        .filter_map(|row| {
            let guest_index = row["guestIdx"].as_u64()? as usize;
            let guest_id = guest_ids.get(guest_index)?;
            let room_id = room_ids.get(value_text(&row, "roomNum", ""))?;
            let room_type_id = room_type_ids.get(value_text(&row, "typeKey", ""))?;
            let rate_plan_id = rate_plan_ids.get(value_text(&row, "rpKey", ""))?;
            let arrival_days = row["arrival"].as_i64()?;
            let departure_days = row["departure"].as_i64()?;
            let arrival = today.checked_add_signed(chrono::Duration::days(arrival_days))?;
            let departure = today.checked_add_signed(chrono::Duration::days(departure_days))?;
            Some(json!({
                "id": Uuid::new_v4().to_string(),
                "guestId": guest_id,
                "roomId": room_id,
                "roomTypeId": room_type_id,
                "ratePlanId": rate_plan_id,
                "arrival": arrival.format("%Y-%m-%d").to_string(),
                "departure": departure.format("%Y-%m-%d").to_string(),
                "status": row["status"],
                "source": row["source"],
                "amount": row["amount"],
            }))
        })
        .collect();

    let housekeeping_defs: Vec<Value> = declared_literal(source, root, "hkTasks")
        .and_then(|node| static_literal(node, source))
        .and_then(|value| value.as_array().cloned())
        .unwrap_or_default();
    let housekeeping: Vec<Value> = housekeeping_defs
        .into_iter()
        .filter_map(|row| {
            let room_id = room_ids.get(value_text(&row, "roomNum", ""))?;
            Some(json!({
                "id": Uuid::new_v4().to_string(),
                "taskType": row["type"],
                "priority": row["priority"].as_u64().unwrap_or(0),
                "status": row["status"],
                "roomId": room_id,
                "notes": "",
            }))
        })
        .collect();
    let services: Vec<Value> = direct_table_groups(source, root, "services")
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": Uuid::new_v4().to_string(),
                "name": row["name"],
                "description": row["description"].as_str().unwrap_or(""),
                "price": row["price"],
                "currency": property_source["currency"].as_str().unwrap_or("EUR"),
                "active": row["isActive"].as_bool().unwrap_or(true),
            })
        })
        .collect();
    let channels: Vec<Value> = direct_table_groups(source, root, "channelConnections")
        .into_iter()
        .flatten()
        .map(|row| {
            json!({
                "id": Uuid::new_v4().to_string(),
                "name": row["channelName"],
                "code": row["channelCode"],
                "active": row["status"] == "active",
            })
        })
        .collect();

    let profile_groups = direct_table_groups(source, root, "taxProfiles");
    let rule_groups = direct_table_groups(source, root, "taxRules");
    let mut tax_profiles = Vec::new();
    for (index, group) in profile_groups.into_iter().enumerate() {
        for mut row in group {
            let id = Uuid::new_v4().to_string();
            row["id"] = json!(id);
            row["country"] = json!(row["jurisdictionCode"]
                .as_str()
                .unwrap_or("")
                .split('-')
                .next()
                .unwrap_or(""));
            row["type"] = json!("percentage");
            row["active"] = row["isActive"].clone();
            row["rates"] = Value::Array(
                rule_groups
                    .get(index)
                    .cloned()
                    .unwrap_or_default()
                    .into_iter()
                    .enumerate()
                    .map(|(rule_index, mut rule)| {
                        rule["name"] = rule["name"].clone();
                        rule["code"] = rule["code"].clone();
                        rule["type"] = rule["type"].clone();
                        rule["rate"] = rule["rate"].clone();
                        rule["appliesToChargeTypes"] = rule["appliesToChargeTypes"].clone();
                        rule["exemptions"] = rule["exemptions"].clone();
                        rule["sortOrder"] = json!(rule_index + 1);
                        rule
                    })
                    .collect(),
            );
            tax_profiles.push(row);
        }
    }

    let booking_engine = direct_table_groups(source, root, "bookingEngineConfig")
        .into_iter()
        .flatten()
        .next()
        .map(|mut row| {
            row["enabled"] = row["isEnabled"].clone();
            row["secondaryColor"] = row["accentColor"].clone();
            row["depositPolicy"] = row["depositPolicy"].clone();
            row
        })
        .unwrap_or_else(|| json!({}));
    Ok(json!({
        "property": property_source,
        "roomTypes": room_types,
        "rooms": rooms,
        "roles": [],
        "users": users,
        "guests": guests,
        "reservations": reservations,
        "ratePlans": rate_plans,
        "services": services,
        "housekeeping": housekeeping,
        "taxProfiles": tax_profiles,
        "channels": channels,
        "bookingEngine": booking_engine,
    }))
}

fn extract_static_seed(source: &str) -> Result<Value, String> {
    if source.contains("db.insert(schema.properties).values(") {
        return extract_haip_static_seed(source);
    }
    let fields: [(&str, &[&str]); 13] = [
        ("property", &["property", "hotel", "hotelProperty"]),
        (
            "roomTypes",
            &["roomTypes", "roomType", "accommodationTypes"],
        ),
        ("rooms", &["rooms", "room"]),
        ("roles", &["roles", "role"]),
        ("users", &["users", "user", "staff"]),
        ("guests", &["guests", "guest"]),
        ("reservations", &["reservations", "reservation", "bookings"]),
        ("ratePlans", &["ratePlans", "ratePlan", "rates"]),
        ("services", &["services", "service"]),
        ("housekeeping", &["housekeeping", "housekeepingTasks"]),
        ("taxProfiles", &["taxProfiles", "taxProfile", "taxes"]),
        ("channels", &["channels", "channel"]),
        ("bookingEngine", &["bookingEngine", "bookingEngineSettings"]),
    ];
    let mut output = Map::new();
    for (field, aliases) in fields {
        'alias: for alias in aliases {
            let patterns = [
                format!("const {alias} ="),
                format!("let {alias} ="),
                format!("var {alias} ="),
                format!("{alias}:"),
            ];
            for pattern in patterns {
                let Some(start) = source.find(&pattern).map(|pos| pos + pattern.len()) else {
                    continue;
                };
                let rest = source[start..].trim_start();
                let Some(open) = rest.chars().next().filter(|c| *c == '{' || *c == '[') else {
                    continue;
                };
                let close = if open == '{' { '}' } else { ']' };
                let mut depth = 0i32;
                let mut string = None;
                let mut escaped = false;
                let mut end = None;
                for (index, character) in rest.char_indices() {
                    if let Some(quote) = string {
                        if escaped {
                            escaped = false;
                        } else if character == '\\' {
                            escaped = true;
                        } else if character == quote {
                            string = None;
                        }
                        continue;
                    }
                    if character == '"' || character == '\'' || character == '`' {
                        string = Some(character);
                        continue;
                    }
                    if character == open {
                        depth += 1;
                    }
                    if character == close {
                        depth -= 1;
                        if depth == 0 {
                            end = Some(index + character.len_utf8());
                            break;
                        }
                    }
                }
                if let Some(end) = end {
                    let literal = &rest[..end];
                    if let Ok(value) = json5::from_str::<Value>(literal) {
                        output.insert(field.to_string(), value);
                        break;
                    }
                }
            }
            if output.contains_key(field) {
                break 'alias;
            }
        }
    }
    if output.is_empty() {
        return Err("Keine statischen Seed-Daten erkannt. Dynamische TypeScript-Ausdrücke werden nicht ausgeführt.".into());
    }
    Ok(Value::Object(output))
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    settings(&state)
}

#[tauri::command]
fn save_settings(haip_path: String, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let haip_path = haip_path.trim();
    if !haip_path.is_empty() {
        let _ = seed_path(haip_path)?;
    }
    let mut value = settings(&state)?;
    value["haipPath"] = json!(haip_path);
    write_json(&state.path("settings/settings.json"), &value)?;
    log_action(&state, "settings-updated", json!({ "haipPath": haip_path }))?;
    Ok(value)
}

#[tauri::command]
fn get_dashboard(state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let hotels = list_hotels(&state)?;
    let backups = list_backups_inner(&state)?;
    let current = settings(&state)?;
    Ok(json!({
        "hotels": hotels,
        "backups": backups.len(),
        "lastGeneratedAt": current["lastGeneratedAt"],
        "lastGeneratedHotel": current["lastGeneratedHotel"],
        "hasGeneratedSeed": state.path("generated/seed.ts").exists()
    }))
}

#[tauri::command]
fn list_hotels_command(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    state.ensure()?;
    list_hotels(&state)
}

#[tauri::command]
fn save_hotel(
    hotel: Value,
    slug: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state.ensure()?;
    let hotel = normalize_hotel(hotel)?;
    let errors = validate_hotel(&hotel);
    if !errors.is_empty() {
        return Err(errors.join("\n"));
    }
    let next_slug = hotel_file_slug(&hotel);
    let target = hotel_file(&state, &next_slug)?;
    if slug.as_deref() != Some(&next_slug) && target.exists() {
        return Err("Ein Hotel mit diesem Hotelcode und Namen existiert bereits.".into());
    }
    write_json(&target, &hotel)?;
    if let Some(old_slug) = slug {
        if old_slug != next_slug {
            let old = hotel_file(&state, &old_slug)?;
            if old.exists() {
                fs::remove_file(old).map_err(display_error)?;
            }
        }
    }
    log_action(
        &state,
        "hotel-saved",
        json!({ "hotel": hotel["property"]["name"] }),
    )?;
    Ok(hotel)
}

#[tauri::command]
fn delete_hotel(slug: String, state: State<'_, AppState>) -> Result<(), String> {
    state.ensure()?;
    let hotel = find_hotel(&state, &slug)?;
    fs::remove_file(hotel_file(&state, &slug)?).map_err(display_error)?;
    log_action(
        &state,
        "hotel-deleted",
        json!({ "hotel": hotel["property"]["name"] }),
    )
}

#[tauri::command]
fn validate_hotel_command(hotel: Value, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let errors = validate_hotel(&normalize_hotel(hotel)?);
    Ok(json!({ "valid": errors.is_empty(), "errors": errors }))
}

#[tauri::command]
fn import_hotel(content: String, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let raw: Value =
        serde_json::from_str(&content).map_err(|_| "Die Datei enthält kein gültiges JSON.")?;
    let hotel = normalize_hotel(raw)?;
    log_action(
        &state,
        "hotel-imported",
        json!({ "source": "json", "hotel": hotel["property"]["name"] }),
    )?;
    Ok(json!({ "hotel": hotel, "warnings": [] }))
}

#[tauri::command]
fn import_seed(content: String, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let raw = extract_static_seed(&content)?;
    let hotel = normalize_hotel(raw)?;
    log_action(
        &state,
        "hotel-imported",
        json!({ "source": "seed.ts", "hotel": hotel["property"]["name"] }),
    )?;
    Ok(
        json!({ "hotel": hotel, "warnings": ["Nur statische Seed-Werte wurden importiert; dynamischer Code und Datenbankzugriffe wurden nicht ausgeführt. Generierte IDs wurden neu vergeben, dynamische Seed-Abschnitte müssen manuell ergänzt werden."] }),
    )
}

#[tauri::command]
fn preview_seed(hotel: Value, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let hotel = normalize_hotel(hotel)?;
    let errors = validate_hotel(&hotel);
    if !errors.is_empty() {
        return Ok(json!({ "source": "", "errors": errors, "warnings": [] }));
    }
    let template =
        fs::read_to_string(state.path("templates/seed.template.ts")).map_err(display_error)?;
    let source = render_seed(&hotel, &template)?;
    let configured_path = settings(&state)?["haipPath"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let warnings = if configured_path.is_empty() {
        vec!["Kein HAIP-Projektordner ausgewählt. Die Seed wird nur lokal erzeugt.".to_string()]
    } else {
        let target = seed_path(&configured_path)?;
        if target.exists() {
            vec![
                "Die vorhandene HAIP-Seed wird vor dem Überschreiben als Backup gesichert."
                    .to_string(),
            ]
        } else {
            Vec::new()
        }
    };
    Ok(json!({
        "source": source,
        "errors": [],
        "warnings": warnings,
        "installedPath": if configured_path.is_empty() { Value::Null } else { json!(configured_path) }
    }))
}

#[tauri::command]
fn generate_seed(hotel: Value, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let hotel = normalize_hotel(hotel)?;
    let errors = validate_hotel(&hotel);
    if !errors.is_empty() {
        return Err(errors.join("\n"));
    }
    let source = render_seed(
        &hotel,
        &fs::read_to_string(state.path("templates/seed.template.ts")).map_err(display_error)?,
    )?;
    write_json(&hotel_file(&state, &hotel_file_slug(&hotel))?, &hotel)?;
    let current = settings(&state)?;
    let target = current["haipPath"]
        .as_str()
        .filter(|path| !path.is_empty())
        .map(seed_path)
        .transpose()?;
    let backup = if let Some(path) = target.as_ref().filter(|path| path.exists()) {
        Some(create_backup(&state, path)?)
    } else {
        None
    };
    let export_base = format!(
        "seed_{}_{}.ts",
        hotel["property"]["code"]
            .as_str()
            .unwrap_or("HOTEL")
            .to_ascii_uppercase(),
        stamp()
    );
    let mut filename = export_base.clone();
    let mut suffix = 1;
    while state.path(&format!("exports/{filename}")).exists() {
        filename = format!("{export_base}_{suffix}.ts");
        suffix += 1;
    }
    atomic_write(&state.path("generated/seed.ts"), source.as_bytes())?;
    atomic_write(
        &state.path(&format!("exports/{filename}")),
        source.as_bytes(),
    )?;
    if let Some(path) = &target {
        atomic_write(path, source.as_bytes())?;
    }

    let mut next = current;
    next["lastGeneratedAt"] = json!(Utc::now().to_rfc3339());
    next["lastGeneratedHotel"] = hotel["property"]["name"].clone();
    write_json(&state.path("settings/settings.json"), &next)?;
    log_action(
        &state,
        "seed-generated",
        json!({ "hotel": hotel["property"]["name"], "filename": filename, "backup": backup, "target": target }),
    )?;
    Ok(json!({ "success": true, "filename": filename, "installedPath": target, "backup": backup }))
}

#[tauri::command]
fn log_error(message: String, state: State<'_, AppState>) -> Result<(), String> {
    state.ensure()?;
    log_action(&state, "error", json!({ "message": message }))
}

fn list_backups_inner(state: &AppState) -> Result<Vec<Value>, String> {
    let mut backups = Vec::new();
    for entry in fs::read_dir(state.path("backups")).map_err(display_error)? {
        let entry = entry.map_err(display_error)?;
        let filename = entry.file_name().to_string_lossy().to_string();
        if filename.starts_with("seed_backup_") && filename.ends_with(".ts") {
            let metadata = entry.metadata().map_err(display_error)?;
            let created = metadata.modified().map_err(display_error)?;
            let datetime: chrono::DateTime<Utc> = created.into();
            backups.push(json!({ "filename": filename, "createdAt": datetime.to_rfc3339(), "size": metadata.len() }));
        }
    }
    backups.sort_by(|a, b| b["createdAt"].as_str().cmp(&a["createdAt"].as_str()));
    Ok(backups)
}

#[tauri::command]
fn list_backups(state: State<'_, AppState>) -> Result<Vec<Value>, String> {
    state.ensure()?;
    list_backups_inner(&state)
}

#[tauri::command]
fn read_backup(filename: String, state: State<'_, AppState>) -> Result<String, String> {
    state.ensure()?;
    fs::read_to_string(backup_path(&state, &filename)?).map_err(display_error)
}

#[tauri::command]
fn delete_backup(filename: String, state: State<'_, AppState>) -> Result<(), String> {
    state.ensure()?;
    fs::remove_file(backup_path(&state, &filename)?).map_err(display_error)?;
    log_action(&state, "backup-deleted", json!({ "filename": filename }))
}

#[tauri::command]
fn restore_backup(filename: String, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let source = backup_path(&state, &filename)?;
    let current = settings(&state)?;
    let target = seed_path(current["haipPath"].as_str().unwrap_or(""))?;
    let rollback = if target.exists() {
        Some(create_backup(&state, &target)?)
    } else {
        None
    };
    let content = fs::read(source).map_err(display_error)?;
    atomic_write(&target, &content)?;
    log_action(
        &state,
        "backup-restored",
        json!({ "filename": filename, "rollbackBackup": rollback }),
    )?;
    Ok(json!({ "success": true, "target": target, "rollbackBackup": rollback }))
}

#[tauri::command]
fn get_template(state: State<'_, AppState>) -> Result<String, String> {
    state.ensure()?;
    fs::read_to_string(state.path("templates/seed.template.ts")).map_err(display_error)
}

#[tauri::command]
fn save_template(source: String, state: State<'_, AppState>) -> Result<Value, String> {
    state.ensure()?;
    let missing: Vec<&str> = PLACEHOLDERS
        .iter()
        .filter_map(|(token, _)| {
            if source.contains(&format!("{{{{{token}}}}}")) {
                None
            } else {
                Some(*token)
            }
        })
        .collect();
    if !missing.is_empty() {
        return Err(format!(
            "Im Template fehlen Platzhalter: {}",
            missing.join(", ")
        ));
    }
    atomic_write(&state.path("templates/seed.template.ts"), source.as_bytes())?;
    log_action(&state, "template-updated", json!({}))?;
    Ok(json!({ "saved": true }))
}

#[tauri::command]
fn export_file(source: String, destination: String) -> Result<(), String> {
    if destination.trim().is_empty() {
        return Err("Exportpfad fehlt.".into());
    }
    atomic_write(Path::new(&destination), source.as_bytes())
}

#[tauri::command]
fn export_hotel(
    slug: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.ensure()?;
    let hotel = find_hotel(&state, &slug)?;
    let text = serde_json::to_string_pretty(&hotel).map_err(display_error)?;
    export_file(text, destination)
}

#[tauri::command]
fn export_backup(
    filename: String,
    destination: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.ensure()?;
    let content = fs::read_to_string(backup_path(&state, &filename)?).map_err(display_error)?;
    export_file(content, destination)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let root = app.path().app_data_dir()?;
            let state = AppState::new(root);
            state.ensure().map_err(std::io::Error::other)?;
            app.manage(state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_dashboard,
            list_hotels_command,
            save_hotel,
            delete_hotel,
            validate_hotel_command,
            import_hotel,
            import_seed,
            preview_seed,
            generate_seed,
            list_backups,
            read_backup,
            delete_backup,
            restore_backup,
            get_template,
            save_template,
            export_file,
            export_hotel,
            export_backup,
            log_error
        ])
        .run(tauri::generate_context!())
        .expect("Tauri application failed");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn static_seed_literals_are_imported_without_execution() {
        let extracted = extract_static_seed(
            r#"
                const property = { name: "Alpenblick", code: "ALP" } as const;
                const rooms = [{ number: "101", roomTypeId: "type-1" }] as const;
            "#,
        )
        .expect("static literals should be detected");
        assert_eq!(extracted["property"]["name"], "Alpenblick");
        assert_eq!(extracted["rooms"][0]["number"], "101");
    }

    #[test]
    fn haip_drizzle_seed_imports_static_rows_without_running_code() {
        let extracted = extract_static_seed(
            r#"
                const PROPERTY_CODE = 'DEMO';
                await db.insert(schema.properties).values({
                    id: propertyId, name: 'Offline Inn', code: PROPERTY_CODE,
                    addressLine1: '1 Main St', countryCode: 'DE', currencyCode: 'EUR',
                    defaultLanguage: 'de', starRating: 4, totalRooms: 12,
                    checkInTime: '15:00', checkOutTime: '11:00'
                });
                await db.insert(schema.roomTypes).values([
                    { id: typeId, propertyId, name: 'Standard', code: 'STD',
                      maxOccupancy: 2, defaultOccupancy: 2, bedCount: 1,
                      squareMeters: 24, isAccessible: false, amenities: ['wifi'], sortOrder: 1 }
                ]);
                await db.insert(schema.services).values([
                    { id: serviceId, propertyId, code: 'BREAKFAST', name: 'Breakfast',
                      description: 'Morning meal', price: '12.00', isActive: true }
                ]);
                const roomTypeIds = { standard: sid('b0000001', 1) };
                const roomDefs = [
                    { number: '101', floor: '1', typeKey: 'standard', status: 'vacant_clean' }
                ];
                const userDefs = [
                    { name: 'Ada Staff', email: 'ada@example.com', roleKey: 'front_desk' }
                ];
                const guestDefs = [
                    { first: 'Ada', last: 'Guest', email: 'guest@example.com',
                      phone: '', vip: 'gold' }
                ];
                const rpIds = { standard: sid('d0000001', 1) };
                const policyIds = { flex: sid('d0500001', 1) };
                await db.insert(schema.cancellationPolicies).values([
                    { id: policyIds.flex, propertyId, name: 'Flexible',
                      description: 'Free cancellation', freeCancelHoursBeforeArrival: 24 }
                ]);
                await db.insert(schema.ratePlans).values([
                    { id: rpIds.standard, propertyId, roomTypeId: roomTypeIds.standard,
                      name: 'Standard BAR', code: 'STD-BAR', type: 'bar',
                      baseAmount: '100.00', currencyCode: 'EUR', mealPlan: 'room_only',
                      cancellationPolicyId: policyIds.flex }
                ]);
                const resDefs = [{
                    guestIdx: 0, arrival: 1, departure: 3, roomNum: '101',
                    typeKey: 'standard', rpKey: 'standard', status: 'confirmed',
                    source: 'direct', amount: 200
                }];
                const hkTasks = [{
                    roomNum: '101', type: 'checkout', status: 'pending', priority: 3
                }];
            "#,
        )
        .expect("static HAIP rows should be recognized");
        assert_eq!(extracted["property"]["name"], "Offline Inn");
        assert_eq!(extracted["property"]["code"], "DEMO");
        assert_eq!(extracted["roomTypes"][0]["name"], "Standard");
        assert_eq!(extracted["roomTypes"][0]["accessible"], false);
        assert_eq!(extracted["services"][0]["name"], "Breakfast");
        assert_eq!(extracted["rooms"][0]["number"], "101");
        assert_eq!(extracted["users"][0]["role"], "front_desk");
        assert_eq!(extracted["guests"][0]["vipLevel"], "gold");
        assert_eq!(
            extracted["ratePlans"][0]["roomTypeId"],
            extracted["roomTypes"][0]["id"]
        );
        assert_eq!(
            extracted["reservations"][0]["ratePlanId"],
            extracted["ratePlans"][0]["id"]
        );
        assert_eq!(
            extracted["housekeeping"][0]["roomId"],
            extracted["rooms"][0]["id"]
        );
        assert_ne!(extracted["property"]["id"], "propertyId");
        let normalized = normalize_hotel(extracted).expect("imported HAIP data should normalize");
        assert!(
            validate_hotel(&normalized).is_empty(),
            "{:?}",
            validate_hotel(&normalized)
        );
    }

    #[test]
    fn normalization_adds_default_roles_and_stable_ids() {
        let hotel = normalize_hotel(json!({
            "property": { "name": "Test Hotel", "code": "TEST" },
            "users": [{ "name": "Ada", "email": "ada@example.com", "role": "admin" }]
        }))
        .expect("hotel should normalize");
        assert_eq!(hotel["users"][0]["status"], "active");
        assert!(hotel["roles"]
            .as_array()
            .unwrap()
            .iter()
            .any(|role| role["name"] == "admin"));
        assert!(hotel["property"]["id"].as_str().is_some());
        assert!(
            validate_hotel(&hotel).is_empty(),
            "{:?}",
            validate_hotel(&hotel)
        );
    }

    #[test]
    fn reference_validation_rejects_missing_room_categories() {
        let hotel = normalize_hotel(json!({
            "property": { "name": "Test Hotel", "code": "TEST" },
            "rooms": [{ "number": "101", "roomTypeId": "missing" }]
        }))
        .expect("hotel should normalize");
        assert!(validate_hotel(&hotel)
            .iter()
            .any(|error| error.contains("Zimmerkategorie nicht gefunden")));
    }

    #[test]
    fn seed_template_generates_haip_drizzle_inserts() {
        let hotel = normalize_hotel(json!({
            "property": { "name": "Test Hotel", "code": "TEST" }
        }))
        .expect("hotel should normalize");
        let source = render_seed(&hotel, SEED_TEMPLATE).expect("template should render");
        assert!(source.contains("Test Hotel"));
        assert!(source.contains("import { drizzle } from 'drizzle-orm/postgres-js'"));
        assert!(source.contains("db.insert(schema.properties)"));
        assert!(source.contains("db.insert(schema.rolePermissions)"));
        assert!(source.contains("db.insert(schema.bookingEngineConfig)"));
        assert!(!source.contains("{{"));
    }

    #[test]
    fn generated_rows_resolve_booking_and_cancellation_references() {
        let hotel = normalize_hotel(json!({
            "property": { "id": "property-1", "name": "Test Hotel", "code": "TEST" },
            "roomTypes": [{ "id": "type-1", "name": "Standard", "code": "STD" }],
            "rooms": [{ "id": "room-1", "number": "101", "roomTypeId": "type-1" }],
            "roles": [{ "id": "role-1", "name": "front_desk" }],
            "guests": [{ "id": "guest-1", "firstName": "Ada", "lastName": "Lovelace" }],
            "ratePlans": [{
                "id": "rate-1", "name": "Flexible", "code": "FLEX",
                "roomTypeId": "type-1", "baseRate": 100
            }],
            "reservations": [{
                "id": "reservation-1", "guestId": "guest-1", "roomId": "room-1",
                "roomTypeId": "type-1", "ratePlanId": "rate-1",
                "arrival": "2027-01-01", "departure": "2027-01-03",
                "status": "confirmed", "amount": 200
            }]
        }))
        .expect("hotel should normalize");
        assert!(
            validate_hotel(&hotel).is_empty(),
            "{:?}",
            validate_hotel(&hotel)
        );

        let data = build_seed_data(&hotel).expect("seed rows should be built");
        assert_eq!(
            data["reservations"][0]["bookingId"],
            data["bookings"][0]["id"]
        );
        assert_eq!(data["reservations"][0]["nights"], 2);
        assert_eq!(
            data["ratePlans"][0]["cancellationPolicyId"],
            data["cancellationPolicies"][0]["id"]
        );
        let source = render_seed(&hotel, SEED_TEMPLATE).expect("seed should render");
        assert!(source.contains("schema.bookings"));
        assert!(source.contains("schema.reservations"));
        assert!(!source.contains("DEMO_BOOKING_KEY"));
        assert!(!source.contains("images.unsplash.com"));
    }

    #[test]
    fn hotel_slug_matches_unicode_names() {
        let hotel = json!({ "property": { "name": "München Hotel", "code": "BÜH" } });
        assert_eq!(hotel_file_slug(&hotel), "buh-munchen-hotel");
    }

    #[test]
    fn invalid_template_syntax_is_rejected_before_writing() {
        let hotel = normalize_hotel(json!({
            "property": { "name": "Test Hotel", "code": "TEST" }
        }))
        .expect("hotel should normalize");
        let template = format!("{SEED_TEMPLATE}\nconst =;");
        assert!(render_seed(&hotel, &template)
            .unwrap_err()
            .contains("ungültigen TypeScript-Code"));
    }
}
