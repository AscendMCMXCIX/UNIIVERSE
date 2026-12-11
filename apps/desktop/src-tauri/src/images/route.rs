//! The scheme's allowlist: a request's address becomes a `Target`, or is refused (404, with no
//! network). Every image address the web builds has an accepted case below, with the builder it
//! comes from; anything else is refused. The upstream address is rebuilt from the parsed parts on
//! a fixed origin: no text of the request is copied through.
//!
//! The rules for every path:
//!   - at most 512 bytes, as it arrives;
//!   - each segment percent-decoded exactly once, which must give UTF-8;
//!   - no empty segment (no "//", nothing after a final "/"), no "." or "..";
//!   - no decoded '/', '\', '%' (so a second encoding never decodes again), NUL or other control
//!     character;
//!   - a query only where the route takes one, and then exactly `v=` and 1 to 15 digits.

use percent_encoding::percent_decode_str;
use tauri::http::Uri;
use url::Url;

use super::{Picture, Target, AUTHORITY, SCHEME};
use crate::error::Result;
use crate::server::parse_origin;

/// The longest path accepted, in bytes as it arrives (the longest the web builds is about 100).
pub const MAX_PATH: usize = 512;

/// Data Dragon's origin, the only one its images are fetched from.
pub const DATA_DRAGON: &str = "https://ddragon.leagueoflegends.com/";

/// CommunityDragon's origin, the only one its files are fetched from, once the owner lifts D9's
/// refusal (check::COMMUNITY_DRAGON_CAP).
pub const COMMUNITY_DRAGON: &str = "https://raw.communitydragon.org/";

/// The CommunityDragon files the app builds, under its origin: the five position icons
/// (src/domain/role-icons.ts) and the ten ranked-mini-crests (src/components/players/
/// rank-emblem.tsx). Parsed, and refused with nothing fetched while D9's cap is zero.
const COMMUNITY_DRAGON_FILES: [&str; 15] = [
    "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-top.png",
    "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-jungle.png",
    "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-middle.png",
    "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-bottom.png",
    "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions/icon-position-utility.png",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/iron.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/bronze.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/silver.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/gold.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/platinum.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/emerald.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/diamond.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/master.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/grandmaster.svg",
    "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests/challenger.svg",
];

/// The branding route's images (src/domain/branding.ts, BrandAssetKind with or without the still
/// frame); "upload" and anything else are not images.
const BRANDING: [&str; 6] = [
    "logo",
    "logo-static",
    "background",
    "background-static",
    "appBackground",
    "appBackground-static",
];

/// Data Dragon image files may end in these (case aside).
const IMAGE_EXTENSIONS: [&str; 4] = ["png", "jpg", "jpeg", "webp"];

/// The request's target, or None (404, no network).
pub fn parse(uri: &Uri) -> Option<Target> {
    if uri.scheme_str() != Some(SCHEME) || uri.authority().map(|a| a.as_str()) != Some(AUTHORITY) {
        return None;
    }
    let decoded = segments(uri.path())?;
    let parts: Vec<&str> = decoded.iter().map(String::as_str).collect();
    match parts.as_slice() {
        ["ddragon", rest @ ..] if uri.query().is_none() => data_dragon(rest),
        ["cdragon", rest @ ..] if uri.query().is_none() => community_dragon(rest),
        ["server", "api", rest @ ..] => server(rest, uri.query()?),
        _ => None,
    }
}

/// The path's segments, each percent-decoded once and checked by the rules above; None when any
/// rule fails.
pub fn segments(path: &str) -> Option<Vec<String>> {
    if path.len() > MAX_PATH {
        return None;
    }
    path.strip_prefix('/')?.split('/').map(segment).collect()
}

fn segment(raw: &str) -> Option<String> {
    let decoded = percent_decode_str(raw).decode_utf8().ok()?;
    let refused = decoded.is_empty()
        || decoded == "."
        || decoded == ".."
        || decoded
            .chars()
            .any(|c| matches!(c, '/' | '\\' | '%') || c.is_control());
    (!refused).then(|| decoded.into_owned())
}

/// Data Dragon's three shapes:
///   - cdn/{version}/img/{champion|item|spell|passive}/{file}: versioned;
///   - cdn/img/champion/{splash|loading|tiles}/{Id}_{n}.jpg: unversioned;
///   - cdn/img/perk-images/{one to four folders}/{file}.png: unversioned.
fn data_dragon(rest: &[&str]) -> Option<Target> {
    let versioned = match rest {
        ["cdn", version, "img", "champion" | "item" | "spell" | "passive", file]
            if is_version(version) && is_file(file, &IMAGE_EXTENSIONS) =>
        {
            true
        }
        ["cdn", "img", "champion", "splash" | "loading" | "tiles", file] if is_art(file) => false,
        ["cdn", "img", "perk-images", folders @ .., file]
            if (1..=4).contains(&folders.len())
                && folders.iter().all(|f| is_folder(f))
                && is_file(file, &["png"]) =>
        {
            false
        }
        _ => return None,
    };
    Some(Target::DataDragon {
        segments: rest.iter().map(|s| (*s).to_owned()).collect(),
        versioned,
    })
}

fn community_dragon(rest: &[&str]) -> Option<Target> {
    let path = rest.join("/");
    COMMUNITY_DRAGON_FILES
        .iter()
        .find(|known| **known == path)
        .map(|known| Target::CommunityDragon { path: known })
}

/// The server's image routes, each with exactly `v=` and 1 to 15 digits (every builder adds it).
fn server(rest: &[&str], query: &str) -> Option<Target> {
    let version = query
        .strip_prefix("v=")
        .filter(|v| (1..=15).contains(&v.len()) && v.bytes().all(|b| b.is_ascii_digit()))?
        .to_owned();
    let picture = |folder: &str| match folder {
        "avatars" => Some(Picture::Avatar),
        "card-banners" => Some(Picture::CardBanner),
        _ => None,
    };
    match rest {
        ["branding", asset] => BRANDING
            .iter()
            .find(|known| *known == asset)
            .map(|asset| Target::Branding { asset, version }),
        ["public", folder, id] if is_uuid(id) => Some(Target::Public {
            picture: picture(folder)?,
            id: (*id).to_owned(),
            version,
        }),
        [folder, id] if is_uuid(id) => Some(Target::Member {
            picture: picture(folder)?,
            id: (*id).to_owned(),
            version,
        }),
        _ => None,
    }
}

/// A Data Dragon version as the web checks it (src/domain/champion-lookup/view.ts):
/// ^\d{1,3}(\.\d{1,4}){1,3}$.
fn is_version(value: &str) -> bool {
    let parts: Vec<&str> = value.split('.').collect();
    (2..=4).contains(&parts.len())
        && parts.iter().enumerate().all(|(i, part)| {
            let longest = if i == 0 { 3 } else { 4 };
            (1..=longest).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_digit())
        })
}

/// ^[A-Za-z0-9_][A-Za-z0-9_.\- ]{0,99}\.(extension)$, the extension in any case, and no "..".
fn is_file(file: &str, extensions: &[&str]) -> bool {
    let Some((stem, extension)) = file.rsplit_once('.') else {
        return false;
    };
    stem.bytes()
        .next()
        .is_some_and(|b| b.is_ascii_alphanumeric() || b == b'_')
        && stem.len() <= 100
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.- ".contains(&b))
        && !file.contains("..")
        && extensions.iter().any(|e| extension.eq_ignore_ascii_case(e))
}

/// {Id}_{n}.jpg: Id ^[A-Za-z0-9]{1,40}$, n ^\d{1,4}$.
fn is_art(file: &str) -> bool {
    let Some((id, number)) = file.strip_suffix(".jpg").and_then(|n| n.rsplit_once('_')) else {
        return false;
    };
    (1..=40).contains(&id.len())
        && id.bytes().all(|b| b.is_ascii_alphanumeric())
        && (1..=4).contains(&number.len())
        && number.bytes().all(|b| b.is_ascii_digit())
}

/// ^[A-Za-z0-9_\-]{1,64}$.
fn is_folder(folder: &str) -> bool {
    (1..=64).contains(&folder.len())
        && folder
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A canonical UUID, as PostgreSQL writes one: 8-4-4-4-12 lowercase hexadecimal digits.
fn is_uuid(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                matches!(b, b'0'..=b'9' | b'a'..=b'f')
            }
        })
}

/// Where the images that are not the server's come from: Data Dragon's origin and
/// CommunityDragon's. A build has `Origins::release()`, the two constants above: no environment
/// variable, setting or flag changes them. Tests point them at local servers (`Origins::new`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origins {
    data_dragon: Url,
    community_dragon: Url,
}

impl Origins {
    /// A build's origins.
    pub fn release() -> Origins {
        Origins {
            data_dragon: Url::parse(DATA_DRAGON).expect("Data Dragon's origin is a valid URL"),
            community_dragon: Url::parse(COMMUNITY_DRAGON)
                .expect("CommunityDragon's origin is a valid URL"),
        }
    }

    /// Other origins, for tests: each https, or http on a loopback address, as the server's may be
    /// (server::parse_origin), and an origin only.
    pub fn new(data_dragon: &str, community_dragon: &str) -> Result<Origins> {
        Ok(Origins {
            data_dragon: parse_origin(data_dragon)?,
            community_dragon: parse_origin(community_dragon)?,
        })
    }

    /// Whether both are https, as a build's are: their client then refuses any other scheme.
    pub fn https(&self) -> bool {
        self.data_dragon.scheme() == "https" && self.community_dragon.scheme() == "https"
    }
}

impl Target {
    /// The address the image is fetched from, rebuilt from the parsed parts: Data Dragon's and
    /// CommunityDragon's images on their origins in `origins`, the server's on `server`, the
    /// build's own (members' pictures through the bearer routes under /api/desktop/images/,
    /// branding and public pictures through their public routes). None for a server image when
    /// there is no server.
    pub fn upstream_on(&self, server: Option<&Url>, origins: &Origins) -> Option<Url> {
        let (mut url, path, version): (Url, Vec<&str>, Option<&str>) = match self {
            Target::DataDragon { segments, .. } => (
                origins.data_dragon.clone(),
                segments.iter().map(String::as_str).collect(),
                None,
            ),
            Target::CommunityDragon { path } => (
                origins.community_dragon.clone(),
                path.split('/').collect(),
                None,
            ),
            Target::Member {
                picture,
                id,
                version,
            } => (
                server?.clone(),
                vec!["api", "desktop", "images", picture.folder(), id.as_str()],
                Some(version.as_str()),
            ),
            Target::Branding { asset, version } => (
                server?.clone(),
                vec!["api", "branding", *asset],
                Some(version.as_str()),
            ),
            Target::Public {
                picture,
                id,
                version,
            } => (
                server?.clone(),
                vec!["api", "public", picture.folder(), id.as_str()],
                Some(version.as_str()),
            ),
        };
        url.set_fragment(None);
        url.set_query(None);
        url.path_segments_mut().ok()?.clear().extend(path);
        if let Some(version) = version {
            url.set_query(Some(&format!("v={version}")));
        }
        Some(url)
    }

    /// The address the image is fetched from in a build: `upstream_on` with the release origins.
    pub fn upstream(&self, server: &Url) -> Option<Url> {
        self.upstream_on(Some(server), &Origins::release())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const UUID: &str = "3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f60718";

    fn uri(address: &str) -> Uri {
        address.parse().unwrap_or_else(|e| panic!("{address}: {e}"))
    }

    fn at(path: &str) -> Option<Target> {
        parse(&uri(&format!("imagecache://localhost/{path}")))
    }

    fn server() -> Url {
        crate::server::parse_origin("https://uniiverse.example").unwrap()
    }

    /// The address a target is fetched from, for the assertions.
    fn upstream(path: &str) -> String {
        at(path)
            .unwrap_or_else(|| panic!("refused: {path}"))
            .upstream(&server())
            .unwrap_or_else(|| panic!("no upstream: {path}"))
            .to_string()
    }

    #[test]
    fn accepts_every_data_dragon_address_the_web_builds() {
        // (builder, the web's address after "https://ddragon.leagueoflegends.com/", versioned)
        let cases = [
            // src/server/riot/static/assets.ts:293, assetUrl.item
            ("assets.ts:293", "cdn/16.22.1/img/item/3078.png", true),
            // assets.ts:294, assetUrl.spell
            (
                "assets.ts:294",
                "cdn/16.22.1/img/spell/SummonerFlash.png",
                true,
            ),
            // assets.ts:295, assetUrl.rune with a rune's icon from runesReforged.json
            (
                "assets.ts:295",
                "cdn/img/perk-images/Styles/Precision/Conqueror/Conqueror.png",
                false,
            ),
            // assets.ts:295 with a rune tree's icon (src/server/players/match-history.ts:237)
            (
                "assets.ts:295",
                "cdn/img/perk-images/Styles/7201_Precision.png",
                false,
            ),
            // src/server/riot/static/ddragon.ts:94, championPortraitUrl
            (
                "ddragon.ts:94",
                "cdn/16.22.1/img/champion/MonkeyKing.png",
                true,
            ),
            // ddragon.ts:99, championLoadingUrl
            (
                "ddragon.ts:99",
                "cdn/img/champion/loading/Aatrox_0.jpg",
                false,
            ),
            // src/server/riot/static/skin-art.ts:19, splashUrl
            (
                "skin-art.ts:19",
                "cdn/img/champion/splash/Aatrox_12.jpg",
                false,
            ),
            // src/domain/player-card.ts:61-64, championArtUrl: splash, loading and tiles
            (
                "player-card.ts:63",
                "cdn/img/champion/splash/Kaisa_1.jpg",
                false,
            ),
            (
                "player-card.ts:63",
                "cdn/img/champion/loading/Kaisa_1.jpg",
                false,
            ),
            (
                "player-card.ts:63",
                "cdn/img/champion/tiles/MonkeyKing_3.jpg",
                false,
            ),
            // src/domain/champion-lookup/view.ts:89, abilityIconUrl: the passive, a spell, and a
            // file name with a space, which encodeURIComponent writes as %20
            (
                "view.ts:89",
                "cdn/16.22.1/img/passive/Renekton_Predator.png",
                true,
            ),
            (
                "view.ts:89",
                "cdn/16.22.1/img/spell/RivenTriCleave.png",
                true,
            ),
            (
                "view.ts:89",
                "cdn/16.22.1/img/passive/Gnar%20Passive.png",
                true,
            ),
            // src/server/riot/static/build-icons.ts:21, shardIcon
            (
                "build-icons.ts:21",
                "cdn/img/perk-images/StatMods/StatModsAdaptiveForceIcon.png",
                false,
            ),
        ];
        for (builder, path, versioned) in cases {
            let target = at(&format!("ddragon/{path}"))
                .unwrap_or_else(|| panic!("{builder} refused: {path}"));
            assert_eq!(target.versioned(), versioned, "{builder}: {path}");
            assert_eq!(
                upstream(&format!("ddragon/{path}")),
                format!("{DATA_DRAGON}{path}"),
                "{builder}: the upstream address is the web's own"
            );
        }
    }

    #[test]
    fn accepts_every_server_image_address_the_web_builds() {
        // (builder, the web's address after the origin, the address fetched from)
        let cases = [
            // src/server/repositories/users.ts:43, avatarUrl
            (
                "users.ts:43",
                format!("api/avatars/{UUID}?v=1733700000"),
                format!("api/desktop/images/avatars/{UUID}?v=1733700000"),
            ),
            // src/server/repositories/profile.ts:109, avatarUrlsByPlayer
            (
                "profile.ts:109",
                format!("api/avatars/{UUID}?v=7"),
                format!("api/desktop/images/avatars/{UUID}?v=7"),
            ),
            // src/server/actions/account.ts:116, uploadAvatarAction's answer
            (
                "account.ts:116",
                format!("api/avatars/{UUID}?v=1733700001"),
                format!("api/desktop/images/avatars/{UUID}?v=1733700001"),
            ),
            // src/domain/card-style.ts:440, cardBannerUrl
            (
                "card-style.ts:440",
                format!("api/card-banners/{UUID}?v=1733700002"),
                format!("api/desktop/images/card-banners/{UUID}?v=1733700002"),
            ),
            // src/server/public/team.ts:48, publicAvatarUrl
            (
                "team.ts:48",
                format!("api/public/avatars/{UUID}?v=1733700003"),
                format!("api/public/avatars/{UUID}?v=1733700003"),
            ),
            // src/server/public/team.ts:52, publicLook's banner
            (
                "team.ts:52",
                format!("api/public/card-banners/{UUID}?v=1733700004"),
                format!("api/public/card-banners/{UUID}?v=1733700004"),
            ),
        ];
        for (builder, path, fetched) in cases {
            assert_eq!(
                upstream(&format!("server/{path}")),
                format!("https://uniiverse.example/{fetched}"),
                "{builder}"
            );
        }
        // src/domain/branding.ts:95: each kind, with or without its still frame; the version is
        // the upload's time in milliseconds (src/server/repositories/branding.ts:16).
        for asset in BRANDING {
            let path = format!("api/branding/{asset}?v=1733700000123");
            assert_eq!(
                upstream(&format!("server/{path}")),
                format!("https://uniiverse.example/{path}"),
                "branding.ts:95 {asset}"
            );
        }
    }

    #[test]
    fn server_pictures_keep_their_kind() {
        assert_eq!(
            at(&format!("server/api/card-banners/{UUID}?v=1")),
            Some(Target::Member {
                picture: Picture::CardBanner,
                id: UUID.into(),
                version: "1".into()
            })
        );
        assert_eq!(
            at(&format!("server/api/public/avatars/{UUID}?v=2")),
            Some(Target::Public {
                picture: Picture::Avatar,
                id: UUID.into(),
                version: "2".into()
            })
        );
        assert_eq!(
            at("server/api/branding/appBackground-static?v=3"),
            Some(Target::Branding {
                asset: "appBackground-static",
                version: "3".into()
            })
        );
    }

    #[test]
    fn parses_the_fifteen_community_dragon_files_on_their_origin() {
        let mut parsed = 0;
        for path in COMMUNITY_DRAGON_FILES {
            let target = at(&format!("cdragon/{path}")).unwrap_or_else(|| panic!("{path}"));
            assert_eq!(target, Target::CommunityDragon { path });
            // The address the web uses; the scheme handler refuses it while D9's cap is zero.
            assert_eq!(
                target.upstream(&server()).map(String::from),
                Some(format!("{COMMUNITY_DRAGON}{path}"))
            );
            parsed += 1;
        }
        assert_eq!(parsed, 15);
        // What the builders give: src/domain/role-icons.ts:11-15 and rank-emblem.tsx:32.
        let base = "latest/plugins/rcp-fe-lol-clash/global/default/assets/images/position-selector/positions";
        for role in ["top", "jungle", "middle", "bottom", "utility"] {
            assert!(at(&format!("cdragon/{base}/icon-position-{role}.png")).is_some());
        }
        let crests =
            "latest/plugins/rcp-fe-lol-static-assets/global/default/images/ranked-mini-crests";
        for tier in [
            "iron",
            "bronze",
            "silver",
            "gold",
            "platinum",
            "emerald",
            "diamond",
            "master",
            "grandmaster",
            "challenger",
        ] {
            assert!(at(&format!("cdragon/{crests}/{tier}.svg")).is_some());
        }
        // Any other CommunityDragon path is refused.
        for other in [
            format!("cdragon/{crests}/unranked.svg"),
            format!("cdragon/{crests}/IRON.svg"),
            format!("cdragon/{base}/icon-position-top.png/x"),
            "cdragon/latest/plugins/rcp-be-lol-game-data/global/default/v1/perks.json".into(),
            format!("cdragon/{base}/icon-position-top.png?v=1"),
        ] {
            assert_eq!(at(&other), None, "{other}");
        }
    }

    /// Each refused case in the design, by name. None of them reaches a target.
    #[test]
    fn refuses_traversal_and_encodings() {
        let good = "ddragon/cdn/16.22.1/img/champion/Aatrox.png";
        assert!(at(good).is_some(), "the control case");
        let long_name = format!("ddragon/cdn/16.22.1/img/item/{}.png", "a".repeat(101));
        let cases = [
            (
                "a dot-dot segment",
                "ddragon/cdn/../cdn/16.22.1/img/champion/Aatrox.png",
            ),
            (
                "a dot-dot at the end",
                "ddragon/cdn/16.22.1/img/champion/..",
            ),
            (
                "a dot segment",
                "ddragon/./cdn/16.22.1/img/champion/Aatrox.png",
            ),
            (
                "an encoded dot-dot",
                "ddragon/cdn/%2e%2e/cdn/16.22.1/img/champion/Aatrox.png",
            ),
            (
                "an encoded dot-dot, capitals",
                "ddragon/cdn/%2E%2E/img/champion/Aatrox.png",
            ),
            (
                "half an encoded dot-dot",
                "ddragon/cdn/.%2e/img/champion/Aatrox.png",
            ),
            (
                "a double-encoded dot-dot",
                "ddragon/cdn/%252e%252e/img/champion/Aatrox.png",
            ),
            // Decoded twice, this would be "Aatrox.png": the parser decodes once.
            (
                "a double-encoded letter",
                "ddragon/cdn/16.22.1/img/champion/Aatro%2578.png",
            ),
            (
                "a double-encoded slash",
                "ddragon/cdn/16.22.1/img/champion%252FAatrox.png",
            ),
            (
                "an encoded slash",
                "ddragon/cdn/16.22.1/img/champion%2FAatrox.png",
            ),
            (
                "an encoded slash, lower case",
                "ddragon/cdn%2f16.22.1/img/champion/Aatrox.png",
            ),
            (
                "a backslash",
                "ddragon/cdn/16.22.1/img/champion/..\\Aatrox.png",
            ),
            (
                "an encoded backslash",
                "ddragon/cdn/16.22.1/img/champion/..%5CAatrox.png",
            ),
            (
                "an encoded percent sign",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%25.png",
            ),
            (
                "an encoded NUL",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%00.png",
            ),
            (
                "an encoded control character",
                "ddragon/cdn/16.22.1/img/champion/Aat%01rox.png",
            ),
            (
                "an encoded DEL",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%7F.png",
            ),
            (
                "an encoded line feed",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%0A.png",
            ),
            (
                "an encoded C1 control character",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%C2%85.png",
            ),
            (
                "an overlong encoding of a dot",
                "ddragon/cdn/%C0%AE%C0%AE/img/champion/Aatrox.png",
            ),
            (
                "invalid UTF-8",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%FF.png",
            ),
            // A malformed escape is left as it is by the one decoding, so its '%' is refused.
            (
                "a malformed escape",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%zz.png",
            ),
            (
                "a lone percent sign",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%.png",
            ),
            (
                "an escape cut short at the end",
                "ddragon/cdn/16.22.1/img/champion/Aatrox.png%2",
            ),
            (
                "an encoded question mark",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%3F.png",
            ),
            (
                "an encoded hash",
                "ddragon/cdn/16.22.1/img/champion/Aatrox%23.png",
            ),
            (
                "full-width dots",
                "ddragon/cdn/%EF%BC%8E%EF%BC%8E/img/champion/Aatrox.png",
            ),
            (
                "an encoded letter outside ASCII",
                "ddragon/cdn/16.22.1/img/champion/Aatr%C3%B6x.png",
            ),
            (
                "a raw letter outside ASCII",
                "ddragon/cdn/16.22.1/img/champion/Aatr\u{f6}x.png",
            ),
            (
                "an empty segment",
                "ddragon//cdn/16.22.1/img/champion/Aatrox.png",
            ),
            (
                "an empty segment inside",
                "ddragon/cdn/16.22.1/img//champion/Aatrox.png",
            ),
            (
                "a trailing slash",
                "ddragon/cdn/16.22.1/img/champion/Aatrox.png/",
            ),
            ("only a slash", ""),
            (
                "an empty folder in perk images",
                "ddragon/cdn/img/perk-images//Styles/x.png",
            ),
            (
                "a query on Data Dragon",
                "ddragon/cdn/16.22.1/img/champion/Aatrox.png?v=1",
            ),
            (
                "an empty query on Data Dragon",
                "ddragon/cdn/16.22.1/img/champion/Aatrox.png?",
            ),
            (
                "an unknown first segment",
                "cdn/16.22.1/img/champion/Aatrox.png",
            ),
            (
                "an unknown first segment, http",
                "https/ddragon.leagueoflegends.com/cdn/x.png",
            ),
            (
                "Data Dragon's data, not an image",
                "ddragon/cdn/16.22.1/data/en_US/champion.json",
            ),
            (
                "an unknown image folder",
                "ddragon/cdn/16.22.1/img/profileicon/1.png",
            ),
            (
                "a version with letters",
                "ddragon/cdn/lolpatch_7.20/img/champion/Aatrox.png",
            ),
            (
                "a version of one number",
                "ddragon/cdn/16/img/champion/Aatrox.png",
            ),
            (
                "a version too long",
                "ddragon/cdn/1234.1.1/img/champion/Aatrox.png",
            ),
            (
                "a version of five numbers",
                "ddragon/cdn/1.2.3.4.5/img/champion/Aatrox.png",
            ),
            (
                "a file starting with a dot",
                "ddragon/cdn/16.22.1/img/champion/.Aatrox.png",
            ),
            (
                "a file starting with a space",
                "ddragon/cdn/16.22.1/img/champion/%20Aatrox.png",
            ),
            (
                "a file with two dots",
                "ddragon/cdn/16.22.1/img/champion/Aat..rox.png",
            ),
            (
                "a file that is not an image",
                "ddragon/cdn/16.22.1/img/champion/Aatrox.svg",
            ),
            (
                "a file with no extension",
                "ddragon/cdn/16.22.1/img/champion/Aatrox",
            ),
            (
                "a file with other characters",
                "ddragon/cdn/16.22.1/img/champion/Aat'rox.png",
            ),
            ("a file name too long", long_name.as_str()),
            (
                "art that is not a jpg",
                "ddragon/cdn/img/champion/splash/Aatrox_0.png",
            ),
            (
                "art without a number",
                "ddragon/cdn/img/champion/splash/Aatrox.jpg",
            ),
            (
                "art with a long number",
                "ddragon/cdn/img/champion/splash/Aatrox_12345.jpg",
            ),
            (
                "art with an underscore id",
                "ddragon/cdn/img/champion/splash/Aat_rox_0.jpg",
            ),
            (
                "art of another kind",
                "ddragon/cdn/img/champion/centered/Aatrox_0.jpg",
            ),
            (
                "perk images without a folder",
                "ddragon/cdn/img/perk-images/x.png",
            ),
            (
                "perk images five folders deep",
                "ddragon/cdn/img/perk-images/a/b/c/d/e/x.png",
            ),
            (
                "a perk image that is not a png",
                "ddragon/cdn/img/perk-images/Styles/x.jpg",
            ),
            (
                "a perk folder with a dot",
                "ddragon/cdn/img/perk-images/St.yles/x.png",
            ),
        ];
        for (name, path) in cases {
            assert_eq!(at(path), None, "{name}: {path}");
        }
    }

    #[test]
    fn refuses_server_addresses_the_web_does_not_build() {
        let cases = [
            ("no query", format!("server/api/avatars/{UUID}")),
            ("an empty query", format!("server/api/avatars/{UUID}?")),
            (
                "an extra query key",
                format!("server/api/avatars/{UUID}?v=1&x=2"),
            ),
            ("a second v", format!("server/api/avatars/{UUID}?v=1&v=2")),
            ("another key only", format!("server/api/avatars/{UUID}?x=1")),
            ("an empty v", format!("server/api/avatars/{UUID}?v=")),
            ("a non-digit v", format!("server/api/avatars/{UUID}?v=1a")),
            ("a negative v", format!("server/api/avatars/{UUID}?v=-1")),
            (
                "an encoded digit",
                format!("server/api/avatars/{UUID}?v=%31"),
            ),
            (
                "a 16-digit v",
                format!("server/api/avatars/{UUID}?v=1234567890123456"),
            ),
            ("a capital V", format!("server/api/avatars/{UUID}?V=1")),
            (
                "a capital UUID",
                format!("server/api/avatars/{}?v=1", UUID.to_uppercase()),
            ),
            (
                "a UUID without hyphens",
                format!("server/api/avatars/{}?v=1", UUID.replace('-', "")),
            ),
            (
                "a UUID in braces",
                format!("server/api/avatars/%7B{UUID}%7D?v=1"),
            ),
            (
                "a short UUID",
                format!("server/api/avatars/{}?v=1", &UUID[1..]),
            ),
            (
                "hyphens moved",
                "server/api/avatars/3f2a6c1e9-b4d-4e8f-a1b2-c3d4e5f60718?v=1".into(),
            ),
            (
                "not hexadecimal",
                "server/api/avatars/3f2a6c1e-9b4d-4e8f-a1b2-c3d4e5f6071g?v=1".into(),
            ),
            ("branding upload", "server/api/branding/upload?v=1".into()),
            (
                "an unknown branding image",
                "server/api/branding/favicon?v=1".into(),
            ),
            (
                "a branding image in capitals",
                "server/api/branding/LOGO?v=1".into(),
            ),
            (
                "the desktop route itself",
                format!("server/api/desktop/images/avatars/{UUID}?v=1"),
            ),
            ("another server route", "server/api/health?v=1".into()),
            (
                "another public route",
                format!("server/api/public/team/{UUID}?v=1"),
            ),
            (
                "a picture folder twice",
                format!("server/api/avatars/avatars/{UUID}?v=1"),
            ),
            ("no api segment", format!("server/avatars/{UUID}?v=1")),
            (
                "a dot-dot after server",
                format!("server/api/../api/avatars/{UUID}?v=1"),
            ),
            (
                "an encoded slash in the id",
                format!("server/api/avatars%2F{UUID}?v=1"),
            ),
            (
                "a trailing slash",
                format!("server/api/avatars/{UUID}/?v=1"),
            ),
        ];
        for (name, path) in cases {
            assert_eq!(at(&path), None, "{name}: {path}");
        }
    }

    #[test]
    fn answers_only_its_own_scheme_and_authority() {
        let path = "ddragon/cdn/16.22.1/img/champion/Aatrox.png";
        assert!(parse(&uri(&format!("imagecache://localhost/{path}"))).is_some());
        for address in [
            format!("imagecache://localhost:8080/{path}"),
            format!("imagecache://localhost:/{path}"),
            format!("imagecache://evil.example/{path}"),
            format!("imagecache://imagecache.localhost/{path}"),
            format!("imagecache://user@localhost/{path}"),
            format!("imagecache://LOCALHOST/{path}"),
            format!("imagecache://localhost./{path}"),
            format!("imagecache://127.0.0.1/{path}"),
            // WebView2's form, had wry not turned it back.
            format!("https://imagecache.localhost/{path}"),
            format!("https://localhost/{path}"),
            format!("http://localhost/{path}"),
            format!("ipc://localhost/{path}"),
            format!("/{path}"),
        ] {
            assert_eq!(parse(&uri(&address)), None, "{address}");
        }
    }

    #[test]
    fn a_path_longer_than_512_bytes_is_refused_even_when_it_would_match() {
        // Perk images allow four folders of 64 characters and a 100-character file name: written
        // with encoded spaces it passes 512 bytes, though every decoded segment matches.
        let folders = ["a", "b", "c", "d"].map(|c| c.repeat(64)).join("/");
        let long = format!(
            "ddragon/cdn/img/perk-images/{folders}/x{}y.png",
            "%20".repeat(98)
        );
        assert!(long.len() + 1 > MAX_PATH);
        assert_eq!(at(&long), None);
        let short = format!(
            "ddragon/cdn/img/perk-images/{folders}/x{}y.png",
            "%20".repeat(60)
        );
        assert!(short.len() < MAX_PATH);
        assert!(at(&short).is_some(), "the same shape within the limit");
    }

    #[test]
    fn decodes_each_segment_exactly_once() {
        assert_eq!(
            segments("/a/b%20c/%41"),
            Some(vec!["a".into(), "b c".into(), "A".into()])
        );
        // One decoding leaves a '%', which is refused: never a second decoding.
        assert_eq!(segments("/%2541"), None);
        assert_eq!(segments("/%252e%252e"), None);
        // A malformed escape is not decoded at all, and its '%' is refused the same way.
        assert_eq!(segments("/a%zz"), None);
        assert_eq!(segments("/a%"), None);
        assert_eq!(segments("/a%4"), None);
        // UTF-8 passes the general rules (no route accepts it).
        assert_eq!(segments("/caf%C3%A9"), Some(vec!["café".into()]));
    }

    #[test]
    fn the_general_rules_refuse_each_bad_segment_by_themselves() {
        for (name, path) in [
            ("an empty segment", "/a//b"),
            ("a trailing slash", "/a/"),
            ("the root", "/"),
            ("no leading slash", "a/b"),
            ("a dot", "/a/./b"),
            ("a dot-dot", "/a/../b"),
            ("an encoded dot-dot", "/a/%2e%2e/b"),
            ("an encoded slash", "/a%2Fb"),
            ("a backslash", "/a\\b"),
            ("an encoded backslash", "/a%5cb"),
            ("an encoded percent sign", "/a%25b"),
            ("a NUL", "/a%00b"),
            ("a control character", "/a%1Bb"),
            ("DEL", "/a%7Fb"),
            ("a C1 control character", "/a%C2%9Fb"),
            ("invalid UTF-8", "/a%C3b"),
        ] {
            assert_eq!(segments(path), None, "{name}: {path}");
        }
        assert_eq!(
            segments(&format!("/{}", "a".repeat(MAX_PATH - 1))).map(|s| s.len()),
            Some(1)
        );
        assert_eq!(segments(&format!("/{}", "a".repeat(MAX_PATH))), None);
    }

    /// The fifteen files are the website's own: its builders give exactly these addresses, so a
    /// change there fails here until the list follows it.
    #[test]
    fn the_fifteen_files_are_the_ones_the_website_builds() {
        let web = |parts: &[&str]| {
            let mut path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
            for part in ["..", "..", ".."].iter().chain(parts) {
                path.push(part);
            }
            std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
        };
        let between = |text: &str, start: &str, end: &str| -> String {
            let from = text.find(start).unwrap_or_else(|| panic!("{start}")) + start.len();
            let to = text[from..].find(end).unwrap_or_else(|| panic!("{end}")) + from;
            text[from..to].to_string()
        };
        let mut built = Vec::new();
        // src/domain/role-icons.ts: const BASE = "<address>", then `${BASE}/<file>` per role.
        let icons = web(&["src", "domain", "role-icons.ts"]);
        let base = between(&icons, "const BASE = \"", "\"");
        for line in icons.lines().filter(|line| line.contains("`${BASE}/")) {
            built.push(format!("{base}/{}", between(line, "`${BASE}/", "`")));
        }
        assert_eq!(built.len(), 5, "five position icons");
        // src/components/players/rank-emblem.tsx: TIERS, and rankEmblemUrl's template.
        let emblem = web(&["src", "components", "players", "rank-emblem.tsx"]);
        let tiers = between(&emblem, "const TIERS = [", "]");
        let builder = &emblem[emblem
            .find("function rankEmblemUrl")
            .expect("rankEmblemUrl")..];
        let template = between(builder, "return `", "`");
        let (before, after) = template
            .split_once("${tier.toLowerCase()}")
            .expect("the tier in the template");
        for tier in tiers.split(',') {
            let tier = tier.trim().trim_matches('"').to_lowercase();
            built.push(format!("{before}{tier}{after}"));
        }
        assert_eq!(built.len(), 15, "and ten crests");
        let mut paths: Vec<&str> = built
            .iter()
            .map(|address| {
                address
                    .strip_prefix(COMMUNITY_DRAGON)
                    .unwrap_or_else(|| panic!("not on CommunityDragon's origin: {address}"))
            })
            .collect();
        paths.sort_unstable();
        let mut listed = COMMUNITY_DRAGON_FILES.to_vec();
        listed.sort_unstable();
        assert_eq!(paths, listed);
    }

    #[test]
    fn a_build_fetches_from_two_fixed_origins_and_tests_may_point_elsewhere() {
        let release = Origins::release();
        assert!(release.https());
        let crest = at(&format!("cdragon/{}", COMMUNITY_DRAGON_FILES[5])).unwrap();
        let art = at("ddragon/cdn/img/champion/tiles/Aatrox_0.jpg").unwrap();
        assert_eq!(
            crest.upstream_on(None, &release).unwrap().as_str(),
            format!("{COMMUNITY_DRAGON}{}", COMMUNITY_DRAGON_FILES[5])
        );
        assert_eq!(
            art.upstream_on(None, &release).unwrap().as_str(),
            format!("{DATA_DRAGON}cdn/img/champion/tiles/Aatrox_0.jpg")
        );
        // Tests point them at local servers.
        let local = Origins::new("http://127.0.0.1:4001", "http://127.0.0.1:4002").unwrap();
        assert!(!local.https());
        assert_eq!(
            crest.upstream_on(None, &local).unwrap().as_str(),
            format!("http://127.0.0.1:4002/{}", COMMUNITY_DRAGON_FILES[5])
        );
        assert_eq!(
            art.upstream_on(None, &local).unwrap().as_str(),
            "http://127.0.0.1:4001/cdn/img/champion/tiles/Aatrox_0.jpg"
        );
        assert!(Origins::new("https://a.example", "http://127.0.0.1:4002")
            .is_ok_and(|origins| !origins.https()));
        // The server's images have no address without a server, whatever the origins.
        for path in [
            format!("server/api/avatars/{UUID}?v=5"),
            format!("server/api/public/avatars/{UUID}?v=5"),
            "server/api/branding/logo?v=5".to_string(),
        ] {
            assert_eq!(
                at(&path).unwrap().upstream_on(None, &release),
                None,
                "{path}"
            );
        }
        // Only origins: https, or http on a loopback address.
        for bad in [
            "http://example.com",
            "https://example.com/images",
            "https://example.com/?a=1",
            "https://user@example.com",
            "ftp://127.0.0.1",
            "imagecache://localhost",
            "",
        ] {
            assert!(Origins::new(bad, COMMUNITY_DRAGON).is_err(), "{bad}");
            assert!(Origins::new(DATA_DRAGON, bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn upstream_addresses_are_rebuilt_on_fixed_origins() {
        // The server's origin is the build's; a development server's differs from production's.
        let local = crate::server::parse_origin("http://127.0.0.1:3000").unwrap();
        let target = at(&format!("server/api/avatars/{UUID}?v=5")).unwrap();
        assert_eq!(
            target.upstream(&local).unwrap().as_str(),
            format!("http://127.0.0.1:3000/api/desktop/images/avatars/{UUID}?v=5")
        );
        // A Data Dragon address never takes the server's origin.
        let art = at("ddragon/cdn/img/champion/tiles/Aatrox_0.jpg").unwrap();
        assert_eq!(
            art.upstream(&local).unwrap().as_str(),
            "https://ddragon.leagueoflegends.com/cdn/img/champion/tiles/Aatrox_0.jpg"
        );
        // A space goes upstream encoded once, as the web wrote it.
        let passive = at("ddragon/cdn/16.22.1/img/passive/Gnar%20Passive.png").unwrap();
        assert_eq!(
            passive.upstream(&local).unwrap().path(),
            "/cdn/16.22.1/img/passive/Gnar%20Passive.png"
        );
    }
}
