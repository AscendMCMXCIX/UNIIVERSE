//! What an upstream answer must be before it is answered or kept: a 200, declared as an image (or
//! as bytes), within its source's cap, whose own bytes are a PNG, JPEG, GIF or WebP, or an SVG
//! for the branding logo alone. The answer's type is the one the bytes show, never the declared
//! one. The sniffing follows the server's own upload checks (src/server/images.ts), so the shell
//! refuses what the server would never have stored.

use super::{Source, Target};

const MIB: usize = 1024 * 1024;

/// The largest cap of any source: no entry on disk is larger.
pub const MAX_CAP: usize = 24 * MIB;

/// CommunityDragon's cap: zero, so its 15 files are refused with nothing fetched or kept, and the
/// desktop shows the web's own fallbacks. D9 is open, the owner's to answer: until then ADR 0019
/// (docs/2.0/decisions/0019-decisions-under-delegation.md) ships the fallbacks and builds option A
/// switched off. If the owner chooses A, this constant becomes `64 * 1024`, a change that by the
/// ADR also needs its own security review (it accepts SVG from a third party), a check on Windows
/// that the role icons show, and the image scheme's recorded reach (the register's AW6) widened to
/// these files. They are then fetched from CommunityDragon's origin with the Data Dragon client
/// (no cookie, no credential), checked, kept and refreshed as Data Dragon's unversioned images are.
pub const COMMUNITY_DRAGON_CAP: usize = 0;

/// The largest body accepted from a source, in bytes.
pub fn cap(source: Source) -> usize {
    match source {
        Source::DataDragon => 4 * MIB,
        // Pictures are at most 400 KB as uploaded (AVATAR_MAX_BYTES, src/server/repositories/
        // profile.ts), served as a WebP copy at most 288 px on a side or as the original; banners
        // at most 450 KB (src/server/repositories/card-banners.ts).
        Source::Member | Source::Public => MIB,
        // Uploads go up to 20 MB (BRAND_LIMITS, src/domain/branding.ts).
        Source::Branding => MAX_CAP,
        // Zero until the owner chooses D9's option A: nothing is accepted from it.
        Source::CommunityDragon => COMMUNITY_DRAGON_CAP,
    }
}

/// An image's type, as its bytes show it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Png,
    Jpeg,
    Gif,
    Webp,
    Svg,
}

impl Kind {
    /// The answer's Content-Type.
    pub fn content_type(self) -> &'static str {
        match self {
            Kind::Png => "image/png",
            Kind::Jpeg => "image/jpeg",
            Kind::Gif => "image/gif",
            Kind::Webp => "image/webp",
            Kind::Svg => "image/svg+xml",
        }
    }

    /// The type's byte in an entry's header (store::Entry). Stable: entries on disk keep it.
    pub fn byte(self) -> u8 {
        match self {
            Kind::Png => 1,
            Kind::Jpeg => 2,
            Kind::Gif => 3,
            Kind::Webp => 4,
            Kind::Svg => 5,
        }
    }

    pub fn from_byte(byte: u8) -> Option<Kind> {
        [Kind::Png, Kind::Jpeg, Kind::Gif, Kind::Webp, Kind::Svg]
            .into_iter()
            .find(|kind| kind.byte() == byte)
    }
}

/// Why an answer was refused (7q answers each 502, and keeps nothing).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    /// Not a 200: redirects are not followed, and an error is not an image.
    Status,
    /// Declared as neither an image nor plain bytes.
    Declared,
    /// Larger than the source's cap.
    TooLarge,
    /// The bytes are not an image of an accepted type.
    NotAnImage,
}

/// The answer's image type, or why it is refused, within its source's cap.
pub fn check(
    target: &Target,
    status: u16,
    declared: Option<&str>,
    body: &[u8],
) -> Result<Kind, Refusal> {
    check_within(target, status, declared, body, cap(target.source()))
}

/// `check` within a cap of `cap` bytes: the scheme handler passes `Limits::body_cap`, which is the
/// source's own cap but for CommunityDragon's in tests.
pub fn check_within(
    target: &Target,
    status: u16,
    declared: Option<&str>,
    body: &[u8],
    cap: usize,
) -> Result<Kind, Refusal> {
    if status != 200 {
        return Err(Refusal::Status);
    }
    if !declared.is_some_and(declared_image) {
        return Err(Refusal::Declared);
    }
    if body.len() > cap {
        return Err(Refusal::TooLarge);
    }
    sniff(body, target.svg_allowed()).ok_or(Refusal::NotAnImage)
}

/// A Content-Type of image/<something> or application/octet-stream, parameters aside.
pub fn declared_image(value: &str) -> bool {
    let media = value
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    media
        .strip_prefix("image/")
        .is_some_and(|subtype| !subtype.is_empty())
        || media == "application/octet-stream"
}

/// The bytes' image type: PNG, JPEG, GIF or WebP, as src/server/images.ts sniffImage reads them
/// (at least 24 bytes, so a header cut short is refused; a PNG here also needs its whole signature
/// and its IHDR chunk first, as every PNG has), and SVG only where `svg` allows it, by that file's
/// looksLikeSvg.
pub fn sniff(body: &[u8], svg: bool) -> Option<Kind> {
    if body.len() >= 24 {
        if body.starts_with(b"\x89PNG\r\n\x1a\n") && &body[12..16] == b"IHDR" {
            return Some(Kind::Png);
        }
        if body.starts_with(&[0xff, 0xd8, 0xff]) && jpeg_has_frame(body) {
            return Some(Kind::Jpeg);
        }
        if &body[0..4] == b"RIFF" && &body[8..12] == b"WEBP" && webp_has_image(body) {
            return Some(Kind::Webp);
        }
        if body.starts_with(b"GIF87a") || body.starts_with(b"GIF89a") {
            return Some(Kind::Gif);
        }
    }
    (svg && looks_like_svg(body)).then_some(Kind::Svg)
}

/// A JPEG's segments, walked as the server walks them, reach a frame header (SOF0 to SOF15, other
/// than DHT, JPG and DAC).
fn jpeg_has_frame(body: &[u8]) -> bool {
    let mut i = 2;
    while i + 9 < body.len() {
        if body[i] != 0xff {
            return false;
        }
        let marker = body[i + 1];
        if (0xc0..=0xcf).contains(&marker) && !matches!(marker, 0xc4 | 0xc8 | 0xcc) {
            return true;
        }
        let length = usize::from(u16::from_be_bytes([body[i + 2], body[i + 3]]));
        if length < 2 {
            return false;
        }
        i += 2 + length;
    }
    false
}

/// A WebP's first chunk is a lossy, lossless or extended image header, long enough to hold its size.
fn webp_has_image(body: &[u8]) -> bool {
    match &body[12..16] {
        b"VP8X" | b"VP8 " => body.len() >= 30,
        b"VP8L" => body.len() >= 25,
        _ => false,
    }
}

/// An SVG document: its first KiB, after leading white space, starts with "<svg" or "<?xml", and
/// it holds "<svg" somewhere. The white space is JavaScript's trimStart's, as the server trims it:
/// Unicode's, with the byte order mark and without U+0085.
fn looks_like_svg(body: &[u8]) -> bool {
    let head = String::from_utf8_lossy(&body[..body.len().min(1024)]);
    let head =
        head.trim_start_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'));
    (head.starts_with("<svg") || head.starts_with("<?xml")) && body.windows(4).any(|w| w == b"<svg")
}

#[cfg(test)]
pub(crate) mod samples {
    //! Synthetic images, the smallest that pass the sniffing.

    pub fn png() -> Vec<u8> {
        let mut body = b"\x89PNG\r\n\x1a\n\x00\x00\x00\x0dIHDR".to_vec();
        body.extend_from_slice(&[0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
        body
    }

    pub fn jpeg() -> Vec<u8> {
        // SOI, an APP0 segment of 16 bytes, then a baseline frame header.
        let mut body = vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10];
        body.extend_from_slice(b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00");
        body.extend_from_slice(&[
            0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01, 0x00, 0x01, 0x01, 0x01,
        ]);
        body
    }

    pub fn gif() -> Vec<u8> {
        let mut body = b"GIF89a\x01\x00\x01\x00\x00\x00\x00".to_vec();
        body.resize(26, 0);
        body
    }

    pub fn webp() -> Vec<u8> {
        let mut body = b"RIFF\x1a\x00\x00\x00WEBPVP8L\x0d\x00\x00\x00\x2f".to_vec();
        body.resize(34, 0);
        body
    }

    pub fn svg() -> Vec<u8> {
        b"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1 1\"/>".to_vec()
    }

    /// `body` padded with zeros to `len` bytes: still the same image type to the sniffing.
    pub fn padded(mut body: Vec<u8>, len: usize) -> Vec<u8> {
        body.resize(len, 0);
        body
    }
}

#[cfg(test)]
mod tests {
    use super::samples::*;
    use super::*;
    use crate::images::Picture;

    fn ddragon() -> Target {
        Target::DataDragon {
            segments: vec![],
            versioned: true,
        }
    }

    fn branding(asset: &'static str) -> Target {
        Target::Branding {
            asset,
            version: "1".into(),
        }
    }

    fn member() -> Target {
        Target::Member {
            picture: Picture::Avatar,
            id: "00000000-0000-4000-8000-000000000001".into(),
            version: "1".into(),
        }
    }

    fn public() -> Target {
        Target::Public {
            picture: Picture::CardBanner,
            id: "00000000-0000-4000-8000-000000000001".into(),
            version: "1".into(),
        }
    }

    #[test]
    fn png_jpeg_gif_and_webp_pass_with_their_own_type() {
        for (body, kind) in [
            (png(), Kind::Png),
            (jpeg(), Kind::Jpeg),
            (gif(), Kind::Gif),
            (webp(), Kind::Webp),
        ] {
            assert_eq!(check(&ddragon(), 200, Some("image/png"), &body), Ok(kind));
            assert_eq!(sniff(&body, false), Some(kind));
        }
    }

    #[test]
    fn the_answer_s_type_is_the_bytes_and_not_the_declaration() {
        assert_eq!(
            check(&ddragon(), 200, Some("image/jpeg"), &png()),
            Ok(Kind::Png)
        );
        assert_eq!(
            check(&member(), 200, Some("application/octet-stream"), &webp()),
            Ok(Kind::Webp)
        );
        assert_eq!(Kind::Png.content_type(), "image/png");
        assert_eq!(Kind::Svg.content_type(), "image/svg+xml");
    }

    #[test]
    fn html_text_truncated_and_empty_bodies_fail_whatever_they_declare() {
        let html = b"<!DOCTYPE html><html><head><script>alert(1)</script></head></html>".to_vec();
        let text = b"Not found. This answer is plain text, long enough to sniff.".to_vec();
        let mut truncated_png = png();
        truncated_png.truncate(16);
        let mut truncated_jpeg = jpeg();
        truncated_jpeg.truncate(12);
        let jpeg_without_frame = padded(vec![0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10], 40);
        let mut riff_not_webp = webp();
        riff_not_webp[8..12].copy_from_slice(b"WAVE");
        // The server's sniffing reads "\x89PNG" alone; every PNG also has IHDR as its first chunk.
        let mut png_without_ihdr = png();
        png_without_ihdr[12..16].copy_from_slice(b"IDAT");
        for (name, body) in [
            ("html", html),
            ("text", text),
            ("a truncated png", truncated_png),
            ("a truncated jpeg", truncated_jpeg),
            ("a jpeg with no frame", jpeg_without_frame),
            ("a RIFF that is not WebP", riff_not_webp),
            ("a png whose first chunk is not IHDR", png_without_ihdr),
            ("a png signature alone", b"\x89PNG\r\n\x1a\n".to_vec()),
            ("empty", Vec::new()),
        ] {
            for declared in ["image/png", "application/octet-stream"] {
                assert_eq!(
                    check(&ddragon(), 200, Some(declared), &body),
                    Err(Refusal::NotAnImage),
                    "{name} declared {declared}"
                );
            }
        }
    }

    #[test]
    fn svg_fails_except_for_the_logo_and_its_still_frame() {
        let svg = svg();
        assert_eq!(
            check(&branding("logo"), 200, Some("image/svg+xml"), &svg),
            Ok(Kind::Svg)
        );
        assert_eq!(
            check(&branding("logo-static"), 200, Some("image/svg+xml"), &svg),
            Ok(Kind::Svg)
        );
        for target in [
            branding("background"),
            branding("background-static"),
            branding("appBackground"),
            branding("appBackground-static"),
            ddragon(),
            member(),
            public(),
        ] {
            assert_eq!(
                check(&target, 200, Some("image/svg+xml"), &svg),
                Err(Refusal::NotAnImage),
                "{target:?}"
            );
        }
    }

    #[test]
    fn svg_is_recognised_as_the_server_recognises_it() {
        let good: [&[u8]; 6] = [
            b"<?xml version=\"1.0\"?>\n<svg xmlns=\"http://www.w3.org/2000/svg\"/>",
            b"\n\t  <svg/>",
            "\u{feff}<svg/>".as_bytes(),
            "\u{a0}\u{2028}\u{3000}<svg/>".as_bytes(),
            b"\x0b\x0c\r<svg/>",
            b"<svg/>",
        ];
        for body in good {
            assert_eq!(sniff(body, true), Some(Kind::Svg), "{body:?}");
        }
        let bad: [&[u8]; 6] = [
            b"<html><svg/></html>",
            b"<?xml version=\"1.0\"?><html/>",
            b"svg",
            b"",
            // U+0085 is white space to Unicode, but not to trimStart: the server refuses it.
            "\u{85}<svg/>".as_bytes(),
            b"<SVG/>",
        ];
        for body in bad {
            assert_eq!(sniff(body, true), None, "{body:?}");
        }
        // The opening is looked for in the first KiB only.
        let mut late = vec![b' '; 1024];
        late.extend_from_slice(b"<svg/>");
        assert_eq!(sniff(&late, true), None);
    }

    #[test]
    fn each_cap_passes_at_its_limit_and_fails_one_byte_above() {
        for (target, limit) in [
            (ddragon(), 4 * MIB),
            (member(), MIB),
            (public(), MIB),
            (branding("background"), 24 * MIB),
        ] {
            assert_eq!(cap(target.source()), limit);
            let at_limit = padded(png(), limit);
            assert_eq!(
                check(&target, 200, Some("image/png"), &at_limit),
                Ok(Kind::Png)
            );
            let above = padded(png(), limit + 1);
            assert_eq!(
                check(&target, 200, Some("image/png"), &above),
                Err(Refusal::TooLarge),
                "{target:?}"
            );
        }
        assert_eq!(MAX_CAP, 24 * MIB);
    }

    #[test]
    fn nothing_is_accepted_from_community_dragon_until_d9() {
        let crest = Target::CommunityDragon { path: "x" };
        assert_eq!(COMMUNITY_DRAGON_CAP, 0);
        assert_eq!(cap(Source::CommunityDragon), 0);
        assert_eq!(
            check(&crest, 200, Some("image/png"), &png()),
            Err(Refusal::TooLarge)
        );
    }

    #[test]
    fn with_a_cap_community_dragon_s_crests_pass_as_svg_and_its_icons_as_png() {
        // The cap option A would set: 64 KiB a file.
        let lifted = 64 * 1024;
        let crest = Target::CommunityDragon {
            path: "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg",
        };
        let icon = Target::CommunityDragon {
            path: "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-top.png",
        };
        assert_eq!(
            check_within(&crest, 200, Some("image/svg+xml"), &svg(), lifted),
            Ok(Kind::Svg)
        );
        assert_eq!(
            check_within(&icon, 200, Some("image/png"), &png(), lifted),
            Ok(Kind::Png)
        );
        assert_eq!(
            check_within(&icon, 200, Some("image/svg+xml"), &svg(), lifted),
            Err(Refusal::NotAnImage)
        );
        assert_eq!(
            check_within(
                &icon,
                200,
                Some("image/png"),
                &padded(png(), lifted),
                lifted
            ),
            Ok(Kind::Png)
        );
        assert_eq!(
            check_within(
                &icon,
                200,
                Some("image/png"),
                &padded(png(), lifted + 1),
                lifted
            ),
            Err(Refusal::TooLarge)
        );
        // A cap given here is the only cap: the source's own is not consulted.
        assert_eq!(
            check_within(&ddragon(), 200, Some("image/png"), &padded(png(), 100), 99),
            Err(Refusal::TooLarge)
        );
    }

    #[test]
    fn only_a_200_is_an_image() {
        for status in [
            201, 203, 204, 206, 301, 302, 304, 307, 401, 404, 426, 500, 503,
        ] {
            assert_eq!(
                check(&ddragon(), status, Some("image/png"), &png()),
                Err(Refusal::Status),
                "{status}"
            );
        }
    }

    #[test]
    fn the_declared_type_is_an_image_or_plain_bytes() {
        for good in [
            "image/png",
            "image/jpeg; charset=binary",
            "IMAGE/WEBP",
            " image/gif ",
            "image/svg+xml",
            "application/octet-stream",
        ] {
            assert!(declared_image(good), "{good}");
            assert_eq!(
                check(&ddragon(), 200, Some(good), &png()),
                Ok(Kind::Png),
                "{good}"
            );
        }
        for bad in [
            "text/html",
            "text/plain",
            "application/json",
            "image/",
            "image",
            "application/octet-streamx",
            "",
        ] {
            assert!(!declared_image(bad), "{bad}");
            assert_eq!(
                check(&ddragon(), 200, Some(bad), &png()),
                Err(Refusal::Declared),
                "{bad}"
            );
        }
        assert_eq!(check(&ddragon(), 200, None, &png()), Err(Refusal::Declared));
    }

    #[test]
    fn a_type_s_byte_round_trips() {
        for kind in [Kind::Png, Kind::Jpeg, Kind::Gif, Kind::Webp, Kind::Svg] {
            assert_eq!(Kind::from_byte(kind.byte()), Some(kind));
        }
        assert_eq!(Kind::from_byte(0), None);
        assert_eq!(Kind::from_byte(6), None);
    }
}
