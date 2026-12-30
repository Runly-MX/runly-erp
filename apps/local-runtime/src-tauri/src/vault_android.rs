//! Android protected storage: a non-exportable AES-256-GCM key lives in the hardware-backed Android Keystore (app-bound, never
//! in a file). The purpose is bound as additional authenticated data, so a sealed file cannot be swapped for another one.
//! Output layout: iv(12) || ciphertext+tag. Compiled only for Android; verified in the emulator (scripts/android-lab.mjs).
use jni::objects::{JByteArray, JObject, JValue};
use jni::{AttachGuard, JNIEnv, JavaVM};
const ALIAS: &str = "runly.pos.local-runtime.v1";

fn err<E>(_: E) -> String { "KEYSTORE_FAILED".into() }
/// The process JavaVM, found through the runtime's own `JNI_GetCreatedJavaVMs` (the Keystore needs no Activity or Context).
fn java_vm() -> Result<JavaVM, String> {
    type Get = unsafe extern "C" fn(*mut *mut jni::sys::JavaVM, jni::sys::jsize, *mut jni::sys::jsize) -> jni::sys::jint;
    unsafe {
        let lib = libc::dlopen(c"libnativehelper.so".as_ptr(), libc::RTLD_NOW);
        let sym = if lib.is_null() { std::ptr::null_mut() } else { libc::dlsym(lib, c"JNI_GetCreatedJavaVMs".as_ptr()) };
        if sym.is_null() { return Err("KEYSTORE_FAILED".into()); }
        let get: Get = std::mem::transmute(sym);
        let (mut vm, mut n): (*mut jni::sys::JavaVM, jni::sys::jsize) = (std::ptr::null_mut(), 0);
        if get(&mut vm, 1, &mut n) != 0 || n < 1 || vm.is_null() { return Err("KEYSTORE_FAILED".into()); }
        JavaVM::from_raw(vm).map_err(err)
    }
}
pub(crate) fn with_env<T>(f: impl FnOnce(&mut JNIEnv) -> Result<T, String>) -> Result<T, String> {
    let vm = java_vm()?;
    let mut guard: AttachGuard = vm.attach_current_thread().map_err(err)?;
    let r = f(&mut guard);
    if guard.exception_check().unwrap_or(false) { let _ = guard.exception_clear(); return Err("KEYSTORE_FAILED".into()); }
    r
}
fn s<'a>(e: &mut JNIEnv<'a>, v: &str) -> Result<JObject<'a>, String> { Ok(e.new_string(v).map_err(err)?.into()) }
fn secret_key<'a>(e: &mut JNIEnv<'a>) -> Result<JObject<'a>, String> {
    let ks_cls = e.find_class("java/security/KeyStore").map_err(err)?;
    let ty = s(e, "AndroidKeyStore")?;
    let ks = e.call_static_method(&ks_cls, "getInstance", "(Ljava/lang/String;)Ljava/security/KeyStore;", &[JValue::Object(&ty)]).map_err(err)?.l().map_err(err)?;
    e.call_method(&ks, "load", "(Ljava/security/KeyStore$LoadStoreParameter;)V", &[JValue::Object(&JObject::null())]).map_err(err)?;
    let alias = s(e, ALIAS)?;
    let has = e.call_method(&ks, "containsAlias", "(Ljava/lang/String;)Z", &[JValue::Object(&alias)]).map_err(err)?.z().map_err(err)?;
    if !has {
        let alg = s(e, "AES")?;
        let kg_cls = e.find_class("javax/crypto/KeyGenerator").map_err(err)?;
        let kg = e.call_static_method(&kg_cls, "getInstance", "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;", &[JValue::Object(&alg), JValue::Object(&ty)]).map_err(err)?.l().map_err(err)?;
        let b_cls = e.find_class("android/security/keystore/KeyGenParameterSpec$Builder").map_err(err)?;
        let b = e.new_object(&b_cls, "(Ljava/lang/String;I)V", &[JValue::Object(&alias), JValue::Int(3)]).map_err(err)?; // PURPOSE_ENCRYPT | PURPOSE_DECRYPT
        let str_cls = e.find_class("java/lang/String").map_err(err)?;
        let gcm = s(e, "GCM")?;
        let arr = e.new_object_array(1, &str_cls, &gcm).map_err(err)?;
        let b = e.call_method(&b, "setBlockModes", "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;", &[JValue::Object(&arr)]).map_err(err)?.l().map_err(err)?;
        let pad = s(e, "NoPadding")?;
        let arr = e.new_object_array(1, &str_cls, &pad).map_err(err)?;
        let b = e.call_method(&b, "setEncryptionPaddings", "([Ljava/lang/String;)Landroid/security/keystore/KeyGenParameterSpec$Builder;", &[JValue::Object(&arr)]).map_err(err)?.l().map_err(err)?;
        let b = e.call_method(&b, "setKeySize", "(I)Landroid/security/keystore/KeyGenParameterSpec$Builder;", &[JValue::Int(256)]).map_err(err)?.l().map_err(err)?;
        let spec = e.call_method(&b, "build", "()Landroid/security/keystore/KeyGenParameterSpec;", &[]).map_err(err)?.l().map_err(err)?;
        e.call_method(&kg, "init", "(Ljava/security/spec/AlgorithmParameterSpec;)V", &[JValue::Object(&spec)]).map_err(err)?;
        e.call_method(&kg, "generateKey", "()Ljavax/crypto/SecretKey;", &[]).map_err(err)?;
    }
    e.call_method(&ks, "getKey", "(Ljava/lang/String;[C)Ljava/security/Key;", &[JValue::Object(&alias), JValue::Object(&JObject::null())]).map_err(err)?.l().map_err(err)
}
fn cipher<'a>(e: &mut JNIEnv<'a>, mode: i32, iv: Option<&[u8]>, purpose: &str) -> Result<JObject<'a>, String> {
    let key = secret_key(e)?;
    let c_cls = e.find_class("javax/crypto/Cipher").map_err(err)?;
    let t = s(e, "AES/GCM/NoPadding")?;
    let c = e.call_static_method(&c_cls, "getInstance", "(Ljava/lang/String;)Ljavax/crypto/Cipher;", &[JValue::Object(&t)]).map_err(err)?.l().map_err(err)?;
    match iv {
        Some(iv) => {
            let ivb = e.byte_array_from_slice(iv).map_err(err)?;
            let p_cls = e.find_class("javax/crypto/spec/GCMParameterSpec").map_err(err)?;
            let p = e.new_object(&p_cls, "(I[B)V", &[JValue::Int(128), JValue::Object(&ivb)]).map_err(err)?;
            e.call_method(&c, "init", "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V", &[JValue::Int(mode), JValue::Object(&key), JValue::Object(&p)]).map_err(err)?;
        }
        None => { e.call_method(&c, "init", "(ILjava/security/Key;)V", &[JValue::Int(mode), JValue::Object(&key)]).map_err(err)?; }
    }
    let aad = e.byte_array_from_slice(purpose.as_bytes()).map_err(err)?;
    e.call_method(&c, "updateAAD", "([B)V", &[JValue::Object(&aad)]).map_err(err)?;
    Ok(c)
}
pub fn seal(purpose: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    with_env(|e| {
        let c = cipher(e, 1, None, purpose)?;
        let input = e.byte_array_from_slice(data).map_err(err)?;
        let out = e.call_method(&c, "doFinal", "([B)[B", &[JValue::Object(&input)]).map_err(err)?.l().map_err(err)?;
        let ct = e.convert_byte_array(JByteArray::from(out)).map_err(err)?;
        let ivo = e.call_method(&c, "getIV", "()[B", &[]).map_err(err)?.l().map_err(err)?;
        let mut iv = e.convert_byte_array(JByteArray::from(ivo)).map_err(err)?;
        iv.extend_from_slice(&ct);
        Ok(iv)
    })
}
pub fn open(purpose: &str, data: &[u8]) -> Result<Vec<u8>, String> {
    if data.len() < 12 + 16 { return Err("UNPROTECT_FAILED".into()); }
    with_env(|e| {
        let c = cipher(e, 2, Some(&data[..12]), purpose).map_err(|_| "UNPROTECT_FAILED".to_string())?;
        let input = e.byte_array_from_slice(&data[12..]).map_err(err)?;
        let out = e.call_method(&c, "doFinal", "([B)[B", &[JValue::Object(&input)]).map_err(|_| "UNPROTECT_FAILED".to_string())?.l().map_err(err)?;
        e.convert_byte_array(JByteArray::from(out)).map_err(err)
    })
}
