//! F04-D CP2: customer display (filled in CP2).
use serde_json::Value;
pub fn check_options(_o: &Value) -> Result<Value, String> { Err("DISPLAY_NOT_AVAILABLE".into()) }
