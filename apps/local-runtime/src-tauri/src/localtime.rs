//! Wall-clock text for documents ("YYYY-MM-DD HH:MM"). On Windows the OS converts the instant with the zone rules of
//! that date (DST included); elsewhere, or if the OS call fails, UTC is printed and labelled as such (never guessed).

pub fn local_text(ms: i64) -> String {
    #[cfg(windows)]
    if let Some(s) = windows(ms) { return s; }
    format!("{} UTC", utc_text(ms))
}

/// Days-from-civil inverse (Howard Hinnant), exact for the proleptic Gregorian calendar.
pub fn utc_text(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02} {:02}:{:02}", rem / 3600, rem % 3600 / 60)
}

#[cfg(windows)]
fn windows(ms: i64) -> Option<String> {
    use windows_sys::Win32::Foundation::{FILETIME, SYSTEMTIME};
    use windows_sys::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
    let t = u64::try_from(i128::from(ms) * 10_000 + 116_444_736_000_000_000).ok()?;
    let ft = FILETIME { dwLowDateTime: t as u32, dwHighDateTime: (t >> 32) as u32 };
    // SAFETY: plain out-parameters of documented Win32 calls; a null zone means "the current zone of this machine".
    unsafe {
        let (mut utc, mut loc): (SYSTEMTIME, SYSTEMTIME) = (std::mem::zeroed(), std::mem::zeroed());
        if FileTimeToSystemTime(&ft, &mut utc) == 0 || SystemTimeToTzSpecificLocalTime(std::ptr::null(), &utc, &mut loc) == 0 { return None; }
        Some(format!("{:04}-{:02}-{:02} {:02}:{:02}", loc.wYear, loc.wMonth, loc.wDay, loc.wHour, loc.wMinute))
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn utc_text_known_instants() {
        assert_eq!(super::utc_text(0), "1970-01-01 00:00");
        assert_eq!(super::utc_text(1_798_204_980_000), "2026-12-25 13:23");
        assert_eq!(super::utc_text(951_782_400_000), "2000-02-29 00:00");
    }
}
