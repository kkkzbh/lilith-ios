//! 安卓不替 App 存文字，只在 Android Keystore 里保管加解密用的钥匙：钥匙谁也拿不出来，App 只能请系统用它加密和
//! 解密。所以密钥加密以后放在 App 自己的目录里，拷到别处也打不开。

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use nsh::{
    jni::{
        JNIEnv,
        errors::Result as Java,
        objects::{JByteArray, JObject, JString, JValue},
    },
    with_env,
};

use crate::android;

const STORE: &str = "AndroidKeyStore";
/// 钥匙在 Android Keystore 里的名字。
const ALIAS: &str = "vault";
const CIPHER: &str = "AES/GCM/NoPadding";
const ENCRYPT: i32 = 1;
const DECRYPT: i32 = 2;
/// 每次加密都换的开头，放在密文前面。
const FRESH: usize = 12;

/// 钥匙只造一次：两处同时存东西，后造的会顶掉先造的。
static MAKING: Mutex<()> = Mutex::new(());

pub fn read(name: &str) -> Result<Option<String>, String> {
    let sealed = match fs::read(path(name)?) {
        Ok(sealed) => sealed,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    let (fresh, sealed) = sealed.split_at_checked(FRESH).ok_or("存着的密钥不完整")?;
    let opened = with_env(|env| {
        let Some(key) = key(env)? else {
            return Ok(None);
        };
        let fresh = env.byte_array_from_slice(fresh)?;
        let how = env.new_object(
            "javax/crypto/spec/GCMParameterSpec",
            "(I[B)V",
            &[JValue::Int(128), JValue::Object(&fresh)],
        )?;
        let cipher = cipher(env)?;
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;Ljava/security/spec/AlgorithmParameterSpec;)V",
            &[
                JValue::Int(DECRYPT),
                JValue::Object(&key),
                JValue::Object(&how),
            ],
        )?;
        finish(env, &cipher, name, sealed).map(Some)
    });
    let opened = opened
        .map_err(|error| format!("Android Keystore 解不开：{error}"))?
        .ok_or("Android Keystore 里没有原来的钥匙")?;
    String::from_utf8(opened)
        .map(Some)
        .map_err(|error| error.to_string())
}

pub fn write(name: &str, value: &str) -> Result<(), String> {
    let making = MAKING.lock().unwrap_or_else(PoisonError::into_inner);
    let sealed = with_env(|env| {
        let key = match key(env)? {
            Some(key) => key,
            None => make(env)?,
        };
        let cipher = cipher(env)?;
        env.call_method(
            &cipher,
            "init",
            "(ILjava/security/Key;)V",
            &[JValue::Int(ENCRYPT), JValue::Object(&key)],
        )?;
        let fresh = env.call_method(&cipher, "getIV", "()[B", &[])?.l()?;
        let mut sealed = env.convert_byte_array(JByteArray::from(fresh))?;
        sealed.extend(finish(env, &cipher, name, value.as_bytes())?);
        Ok(sealed)
    });
    drop(making);
    let sealed = sealed.map_err(|error| format!("Android Keystore 用不了：{error}"))?;
    save(&path(name)?, &sealed).map_err(|error| error.to_string())
}

pub fn remove(name: &str) -> Result<(), String> {
    match fs::remove_file(path(name)?) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => Err(error.to_string()),
        _ => Ok(()),
    }
}

/// 密钥是在单独的线程里读写的，nsh 的目录在那里拿不到，所以直接问系统。换一台设备就打不开，用不参加备份的那个目录。
fn path(name: &str) -> Result<PathBuf, String> {
    let folder = with_env(|env| {
        let folder = env
            .call_method(
                android::app(),
                "getNoBackupFilesDir",
                "()Ljava/io/File;",
                &[],
            )?
            .l()?;
        let folder = env
            .call_method(folder, "getPath", "()Ljava/lang/String;", &[])?
            .l()?;
        Ok(String::from(env.get_string(&JString::from(folder))?))
    });
    let folder = folder.map_err(|error| format!("安卓没有给出存东西的目录：{error}"))?;
    Ok(Path::new(&folder).join("vault").join(name))
}

/// 先写到旁边再换过去，写到一半断电也不会丢了原来的。
fn save(path: &Path, sealed: &[u8]) -> io::Result<()> {
    fs::create_dir_all(path.parent().expect("a file in the vault"))?;
    let draft = path.with_extension("new");
    fs::write(&draft, sealed)?;
    fs::rename(draft, path)
}

/// 已经造好的钥匙，其实只是它的代号；没造过时为 `None`。
fn key<'local>(env: &mut JNIEnv<'local>) -> Java<Option<JObject<'local>>> {
    let store = env.new_string(STORE)?;
    let store = env
        .call_static_method(
            "java/security/KeyStore",
            "getInstance",
            "(Ljava/lang/String;)Ljava/security/KeyStore;",
            &[JValue::Object(&store)],
        )?
        .l()?;
    let null = JObject::null();
    env.call_method(
        &store,
        "load",
        "(Ljava/security/KeyStore$LoadStoreParameter;)V",
        &[JValue::Object(&null)],
    )?;
    let alias = env.new_string(ALIAS)?;
    let key = env
        .call_method(
            &store,
            "getKey",
            "(Ljava/lang/String;[C)Ljava/security/Key;",
            &[JValue::Object(&alias), JValue::Object(&null)],
        )?
        .l()?;
    Ok((!key.is_null()).then_some(key))
}

/// 在 Android Keystore 里造一把 256 位的 AES 钥匙。
fn make<'local>(env: &mut JNIEnv<'local>) -> Java<JObject<'local>> {
    const BUILDER: &str = "Landroid/security/keystore/KeyGenParameterSpec$Builder;";
    let alias = env.new_string(ALIAS)?;
    let plan = env.new_object(
        "android/security/keystore/KeyGenParameterSpec$Builder",
        "(Ljava/lang/String;I)V",
        &[JValue::Object(&alias), JValue::Int(ENCRYPT | DECRYPT)],
    )?;
    for (what, value) in [
        ("setBlockModes", "GCM"),
        ("setEncryptionPaddings", "NoPadding"),
    ] {
        let value = env.new_string(value)?;
        let values = env.new_object_array(1, "java/lang/String", value)?;
        env.call_method(
            &plan,
            what,
            format!("([Ljava/lang/String;){BUILDER}"),
            &[JValue::Object(&values)],
        )?;
    }
    env.call_method(
        &plan,
        "setKeySize",
        format!("(I){BUILDER}"),
        &[JValue::Int(256)],
    )?;
    let plan = env
        .call_method(
            &plan,
            "build",
            "()Landroid/security/keystore/KeyGenParameterSpec;",
            &[],
        )?
        .l()?;
    let kind = env.new_string("AES")?;
    let store = env.new_string(STORE)?;
    let maker = env
        .call_static_method(
            "javax/crypto/KeyGenerator",
            "getInstance",
            "(Ljava/lang/String;Ljava/lang/String;)Ljavax/crypto/KeyGenerator;",
            &[JValue::Object(&kind), JValue::Object(&store)],
        )?
        .l()?;
    env.call_method(
        &maker,
        "init",
        "(Ljava/security/spec/AlgorithmParameterSpec;)V",
        &[JValue::Object(&plan)],
    )?;
    env.call_method(&maker, "generateKey", "()Ljavax/crypto/SecretKey;", &[])?
        .l()
}

fn cipher<'local>(env: &mut JNIEnv<'local>) -> Java<JObject<'local>> {
    let how = env.new_string(CIPHER)?;
    env.call_static_method(
        "javax/crypto/Cipher",
        "getInstance",
        "(Ljava/lang/String;)Ljavax/crypto/Cipher;",
        &[JValue::Object(&how)],
    )?
    .l()
}

/// 加密或者解密 `content`。名字也算在里面，把一份换成另一份的名字就解不开。
fn finish(env: &mut JNIEnv<'_>, cipher: &JObject<'_>, name: &str, content: &[u8]) -> Java<Vec<u8>> {
    let name = env.byte_array_from_slice(name.as_bytes())?;
    env.call_method(cipher, "updateAAD", "([B)V", &[JValue::Object(&name)])?;
    let content = env.byte_array_from_slice(content)?;
    let done = env
        .call_method(cipher, "doFinal", "([B)[B", &[JValue::Object(&content)])?
        .l()?;
    env.convert_byte_array(JByteArray::from(done))
}
