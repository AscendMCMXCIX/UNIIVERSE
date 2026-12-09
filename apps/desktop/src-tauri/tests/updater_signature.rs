//! Update signatures as the updater plugin checks them (tauri-plugin-updater's verify_signature:
//! the base64 public key and signature, minisign, then the version in the signed trusted comment).
//! The fixtures were signed once with a throwaway key whose private half was discarded: only
//! public keys are in the repository.

use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};

const DATA: &[u8] = include_bytes!("fixtures/update.bin");
const SIGNATURE: &str = include_str!("fixtures/update.bin.sig");
const PUBLIC_KEY: &str = include_str!("fixtures/update.pub");
const OTHER_PUBLIC_KEY: &str = include_str!("fixtures/other.pub");

fn text(b64: &str) -> String {
    String::from_utf8(STANDARD.decode(b64.trim()).unwrap()).unwrap()
}

/// The trusted comment of a valid signature, or why it is not one.
fn verify(data: &[u8], signature: &str, public_key: &str) -> Result<String, String> {
    let key = PublicKey::decode(&text(public_key)).map_err(|e| e.to_string())?;
    let signature = Signature::decode(&text(signature)).map_err(|e| e.to_string())?;
    key.verify(data, &signature, true)
        .map_err(|e| e.to_string())?;
    Ok(signature.trusted_comment().to_owned())
}

#[test]
fn a_genuine_installer_verifies_and_names_its_version() {
    let comment = verify(DATA, SIGNATURE, PUBLIC_KEY).unwrap();
    assert!(
        comment
            .split('\t')
            .any(|field| field == "version:2.0.0-alpha.1"),
        "{comment}"
    );
}

#[test]
fn a_changed_installer_is_refused() {
    let mut tampered = DATA.to_vec();
    tampered[0] ^= 1;
    assert!(verify(&tampered, SIGNATURE, PUBLIC_KEY).is_err());
    let mut longer = DATA.to_vec();
    longer.push(b'\n');
    assert!(verify(&longer, SIGNATURE, PUBLIC_KEY).is_err());
}

#[test]
fn another_key_s_signature_is_refused() {
    assert!(verify(DATA, SIGNATURE, OTHER_PUBLIC_KEY).is_err());
}

#[test]
fn the_signed_version_cannot_be_rewritten() {
    // Pairing a genuine installer with a newer version number (a downgrade attack) needs the
    // trusted comment changed, which the signature covers.
    let forged = text(SIGNATURE).replace("version:2.0.0-alpha.1", "version:9.9.9");
    assert_ne!(forged, text(SIGNATURE));
    assert!(verify(DATA, &STANDARD.encode(forged), PUBLIC_KEY).is_err());
}
