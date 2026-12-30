//! Bluetooth Classic (SPP) printers of a phone or tablet: the ones already PAIRED in Android's settings, through the framework's
//! BluetoothAdapter (no scan, no pairing, no Activity needed to send). Same contract as the Windows COM path: bytes only, nothing
//! is read back, and a failure after the first byte is uncertain. Compiled only for Android; not yet tried on a real printer.
use crate::transport::ComPort;
use crate::vault_android::with_env;
use jni::objects::{JObject, JObjectArray, JString, JValue};
use jni::JNIEnv;

const SPP: &str = "00001101-0000-1000-8000-00805F9B34FB";
const CHUNK: usize = 1024;
fn e2s<E>(_: E) -> String { "BT".into() }

fn adapter<'a>(e: &mut JNIEnv<'a>) -> Result<JObject<'a>, String> {
    let a = e.call_static_method("android/bluetooth/BluetoothAdapter", "getDefaultAdapter", "()Landroid/bluetooth/BluetoothAdapter;", &[]).map_err(e2s)?.l().map_err(e2s)?;
    if a.is_null() { Err("BT".into()) } else { Ok(a) }
}

/// Paired devices as ports: `name` is the address (what gets stored), `label` what the person sees. Empty without the permission.
pub fn paired() -> Vec<ComPort> {
    with_env(|e| {
        let a = adapter(e)?;
        let set = e.call_method(&a, "getBondedDevices", "()Ljava/util/Set;", &[]).map_err(e2s)?.l().map_err(e2s)?;
        if set.is_null() { return Ok(vec![]); }
        let list: JObjectArray = e.call_method(&set, "toArray", "()[Ljava/lang/Object;", &[]).map_err(e2s)?.l().map_err(e2s)?.into();
        let mut out = vec![];
        for i in 0..e.get_array_length(&list).map_err(e2s)?.min(32) {
            let d = e.get_object_array_element(&list, i).map_err(e2s)?;
            let mut text = |m: &str| -> Result<String, String> {
                let s: JString = e.call_method(&d, m, "()Ljava/lang/String;", &[]).map_err(e2s)?.l().map_err(e2s)?.into();
                if s.is_null() { return Ok(String::new()); }
                let v = e.get_string(&s).map_err(e2s)?.into(); Ok(v)
            };
            let (name, label) = (text("getAddress")?, text("getName")?);
            out.push(ComPort { label: if label.is_empty() { name.clone() } else { label }, name, bluetooth: true, simulated: false });
        }
        Ok(out)
    }).unwrap_or_default()
}

pub fn send(address: &str, bytes: &[u8]) -> Result<(), String> {
    let sent = std::cell::Cell::new(None::<usize>); // None: the link never opened
    with_env(|e| {
        let a = adapter(e)?;
        let addr: JObject = e.new_string(address).map_err(e2s)?.into();
        let d = e.call_method(&a, "getRemoteDevice", "(Ljava/lang/String;)Landroid/bluetooth/BluetoothDevice;", &[JValue::Object(&addr)]).map_err(e2s)?.l().map_err(e2s)?;
        let u: JObject = e.new_string(SPP).map_err(e2s)?.into();
        let uuid = e.call_static_method("java/util/UUID", "fromString", "(Ljava/lang/String;)Ljava/util/UUID;", &[JValue::Object(&u)]).map_err(e2s)?.l().map_err(e2s)?;
        let sock = e.call_method(&d, "createRfcommSocketToServiceRecord", "(Ljava/util/UUID;)Landroid/bluetooth/BluetoothSocket;", &[JValue::Object(&uuid)]).map_err(e2s)?.l().map_err(e2s)?;
        let r = (|| {
            e.call_method(&sock, "connect", "()V", &[]).map_err(e2s)?;
            let os = e.call_method(&sock, "getOutputStream", "()Ljava/io/OutputStream;", &[]).map_err(e2s)?.l().map_err(e2s)?;
            sent.set(Some(0));
            for c in bytes.chunks(CHUNK) {
                let j: JObject = e.byte_array_from_slice(c).map_err(e2s)?.into();
                e.call_method(&os, "write", "([B)V", &[JValue::Object(&j)]).map_err(e2s)?;
                sent.set(Some(sent.get().unwrap_or(0) + c.len()));
                let _ = e.delete_local_ref(j);
            }
            e.call_method(&os, "flush", "()V", &[]).map_err(e2s)?;
            // Closing at once cuts the tail of the ticket on many printers: the radio buffer drains at roughly 10 KB/s.
            std::thread::sleep(std::time::Duration::from_millis(400 + (bytes.len() as u64 / 10).min(6000)));
            Ok(())
        })();
        let _ = e.exception_clear(); // a pending exception would make close() fail and leak the link
        let _ = e.call_method(&sock, "close", "()V", &[]);
        let _ = e.exception_clear();
        r
    }).map_err(|_: String| match sent.get() { None => "BT_OPEN_FAILED:ANDROID", Some(_) => "BT_WRITE_PARTIAL" }.to_string())
}

/// Android 12 and later ask the person before an app may use paired devices. Only called when they tap "Buscar impresoras".
pub fn ask(e: &mut JNIEnv, activity: &JObject) -> Result<(), String> {
    let sdk = e.get_static_field("android/os/Build$VERSION", "SDK_INT", "I").map_err(e2s)?.i().map_err(e2s)?;
    if sdk < 31 { return Ok(()); }
    let p: JObject = e.new_string("android.permission.BLUETOOTH_CONNECT").map_err(e2s)?.into();
    if e.call_method(activity, "checkSelfPermission", "(Ljava/lang/String;)I", &[JValue::Object(&p)]).map_err(e2s)?.i().map_err(e2s)? == 0 { return Ok(()); }
    let list = e.new_object_array(1, "java/lang/String", &p).map_err(e2s)?;
    e.call_method(activity, "requestPermissions", "([Ljava/lang/String;I)V", &[JValue::Object(&list), JValue::Int(9102)]).map_err(e2s)?;
    Ok(())
}
