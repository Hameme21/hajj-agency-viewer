"""Refresh the Bangladesh Hajj agency snapshot and elaborate agency profiles.

Requires: requests, beautifulsoup4
Run:
  python -m pip install requests beautifulsoup4
  python scripts/import_agencies.py
"""

from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import json
import re
import threading
import time
from datetime import datetime, timezone
from pathlib import Path

import requests
from bs4 import BeautifulSoup
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


BASE = "https://hajj.gov.bd/"
DIRECTORY = BASE + "agency-profile"
ACTIVE = BASE + "get-published-agency-list-api"
PREREG = BASE + "get-pre-reg-agency-list-api"
ARCHIVE = BASE + "get-punished-agency-list"
DOD_URL = BASE + "web/get-dod-content-object-2"
CHART_URL = BASE + "web/chart-render"
OUTPUT = Path(__file__).resolve().parents[1] / "data"
DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")

DISTRICTS = {
    "ঢাকা": "Dhaka", "চট্টগ্রাম": "Chattogram", "সিলেট": "Sylhet",
    "নারায়ণগঞ্জ": "Narayanganj", "গাজীপুর": "Gazipur", "সিরাজগঞ্জ": "Sirajganj",
    "রাজশাহী": "Rajshahi", "বগুড়া": "Bogura", "মানিকগঞ্জ": "Manikganj",
    "নরসিংদী": "Narsingdi", "মৌলভীবাজার": "Moulvibazar", "ময়মনসিংহ": "Mymensingh",
    "খুলনা": "Khulna", "দিনাজপুর": "Dinajpur", "ফেনী": "Feni",
    "টাঙ্গাইল": "Tangail", "রংপুর": "Rangpur", "কুষ্টিয়া": "Kushtia",
    "পাবনা": "Pabna", "চাঁপাইনবাবগঞ্জ": "Chapainawabganj", "মুন্সীগঞ্জ": "Munshiganj",
    "নাটোর": "Natore", "সাতক্ষীরা": "Satkhira", "কুমিল্লা": "Cumilla",
    "নেত্রকোনা": "Netrokona", "কক্সবাজার": "Cox’s Bazar", "নওগাঁ": "Naogaon",
    "শেরপুর": "Sherpur", "পটুয়াখালী": "Patuakhali", "ফরিদপুর": "Faridpur",
    "কিশোরগঞ্জ": "Kishoreganj", "বরিশাল": "Barishal", "ব্রাহ্মণবাড়িয়া": "Brahmanbaria",
    "জামালপুর": "Jamalpur", "লালমনিরহাট": "Lalmonirhat", "যশোর": "Jashore",
}
ENGLISH_DISTRICTS = {name.casefold(): name for name in DISTRICTS.values()}
ENGLISH_DISTRICTS["chittagong"] = "Chattogram"

AGE_LABELS = {
    "০ থেকে ১৮": "0–18 yrs",
    "১৮ থেকে ৪০": "18–40 yrs",
    "৪০ থেকে ৬০": "40–60 yrs",
    "৬০ ঊর্ধ্বে": "60+ yrs",
}

DIVISION_LABELS = {
    "ঢাকা": "Dhaka",
    "চট্টগ্রাম": "Chattogram",
    "রাজশাহী": "Rajshahi",
    "খুলনা": "Khulna",
    "সিলেট": "Sylhet",
    "বরিশাল": "Barishal",
    "রংপুর": "Rangpur",
    "ময়মনসিংহ": "Mymensingh",
    "ময়মনসিংহ": "Mymensingh",
}

_thread_local = threading.local()


def make_session():
    session = requests.Session()
    retry = Retry(
        total=3,
        backoff_factor=0.6,
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=("GET",),
    )
    adapter = HTTPAdapter(max_retries=retry, pool_connections=20, pool_maxsize=20)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    session.headers.update({"User-Agent": "HajjAtlasDirectorySync/1.0"})
    return session


def thread_session():
    if not hasattr(_thread_local, "session"):
        _thread_local.session = make_session()
    return _thread_local.session


def en_digits(text):
    return str(text or "").translate(DIGITS)


def to_int(value, default=0):
    try:
        cleaned = re.sub(r"[^\d]", "", en_digits(value))
        return int(cleaned) if cleaned else default
    except (TypeError, ValueError):
        return default


def to_float(value):
    try:
        cleaned = en_digits(value).replace(",", "").strip()
        m = re.search(r"\d+(?:\.\d+)?", cleaned)
        return float(m.group()) if m else None
    except (TypeError, ValueError):
        return None


def district(address):
    if not address:
        return None
    last = address.rstrip(" ,").rsplit(",", 1)[-1].strip()
    if last in DISTRICTS:
        return DISTRICTS[last]
    place = re.sub(r"[-\s]*\d{4}\.?$|\.$", "", last).strip().casefold()
    return ENGLISH_DISTRICTS.get(place)


def get(session, url, params=None):
    response = session.get(url, params=params, timeout=(10, 45))
    response.raise_for_status()
    return response


def agency_rows(session, url, status):
    response = get(session, url)
    page = BeautifulSoup(response.json()["data"]["agencyList"], "html.parser")
    rows = page.select("#agencyListTable tbody tr")
    if not rows or page.select_one("#agencyListTable thead") is None:
        raise ValueError(f"The directory format changed at {url}")
    result = {}
    for serial, row in enumerate(rows, 1):
        cells = row.find_all("td", recursive=False)
        if len(cells) != 7 or cells[0].get_text(strip=True) != str(serial):
            raise ValueError(f"Incomplete or unexpected table at row {serial} of {url}")
        licence = cells[1].get_text(strip=True)
        link = cells[2].find("a")
        name = link.get_text(" ", strip=True)
        if not re.fullmatch(r"\d{4}", licence) or not name or licence in result:
            raise ValueError(f"Invalid or duplicated agency in row {serial}")
        source = BASE + "agencies/" + licence
        if link["href"] != source:
            raise ValueError(f"Unexpected agency link for {licence}")
        address = cells[3].get("id", "").strip() or None
        phone = re.search(r"Phone:\s*(.+)$", cells[3].get_text(" ", strip=True))
        details = list(cells[2].stripped_strings)
        email = next((value for value in details if "@" in value and value != name), None)
        result[licence] = {
            "licence": licence,
            "name": name,
            "address": address,
            "city": district(address),
            "phone": phone.group(1).strip() if phone else None,
            "email": email,
            "source": source,
            "status": status,
        }
    return result


def parse_packages(html_str, season_label):
    if not html_str:
        return []
    soup = BeautifulSoup(html_str, "html.parser")
    packages = []
    for card in soup.select(".lead-agency-haj-package"):
        price_el = card.select_one(".haj-agn-pkg-title h4")
        title_el = card.select_one(".haj-agn-pkg-desc h5")
        price_display = price_el.get_text(" ", strip=True) if price_el else ""
        price = to_float(price_display)
        title = title_el.get_text(" ", strip=True) if title_el else "Hajj Package"
        pkg = {
            "season": season_label,
            "title": title,
            "price": price,
            "price_display": price_display,
            "duration": None,
            "flight_out": None,
            "flight_return": None,
            "makkah_stay": None,
            "makkah_distance": None,
            "makkah_meals": None,
            "makkah_second_stay": None,
            "madinah_stay": None,
            "madinah_distance": None,
            "madinah_meals": None,
            "mina_meals": None,
            "mina_category": None,
            "mina_zone": None,
            "features": [],
        }
        for li in card.select("li"):
            line = re.sub(r"\s+", " ", li.get_text(" ", strip=True))
            if not line:
                continue
            pkg["features"].append(line)
            if line.startswith("প্যাকেজ:"):
                pkg["duration"] = line.split(":", 1)[1].strip()
            elif "ফ্লাইট যাওয়া" in line:
                m_out = re.search(r"ফ্লাইট যাওয়া\s*:\s*(.+?)(?=ফ্লাইট আসা|$)", line)
                m_ret = re.search(r"ফ্লাইট আসা\s*:\s*(.+)$", line)
                if m_out:
                    pkg["flight_out"] = m_out.group(1).strip()
                if m_ret:
                    pkg["flight_return"] = m_ret.group(1).strip()
            elif "মিনা অবস্থান কালীন আহার" in line:
                pkg["mina_meals"] = line.split(":", 1)[1].strip()
            elif "মক্কায় প্রথম আবসনের ধরন" in line:
                pkg["makkah_stay"] = line.split(":", 1)[1].strip()
            elif "মক্কায় অবস্থানকালীন আহার" in line:
                pkg["makkah_meals"] = line.split(":", 1)[1].strip()
            elif "মক্কার হারাম শরীফ হতে হোটেলের দুরত্ব" in line:
                pkg["makkah_distance"] = line.split(":", 1)[1].strip()
            elif "মক্কার দ্বিতীয় আবসনের ধরন" in line:
                pkg["makkah_second_stay"] = line.split(":", 1)[1].strip()
            elif "মদিনার আবাসনের ধরন" in line:
                pkg["madinah_stay"] = line.split(":", 1)[1].strip()
            elif "মদিনার হারাম শরীফ হতে হোটেলের দুরত্ব" in line:
                pkg["madinah_distance"] = line.split(":", 1)[1].strip()
            elif "মদিনায় অবস্থানকালীন আহার" in line:
                pkg["madinah_meals"] = line.split(":", 1)[1].strip()
            elif "মিনায় সার্ভিস ক্যাটাগরির ধরন" in line:
                pkg["mina_category"] = line.split(":", 1)[1].strip()
            elif "মিনার তাঁবুর জোন" in line:
                pkg["mina_zone"] = line.split(":", 1)[1].strip()
        packages.append(pkg)
    return packages


def parse_lead_summary(html_str):
    if not html_str:
        return None
    soup = BeautifulSoup(html_str, "html.parser")
    text = re.sub(r"\s+", " ", soup.get_text(" | ", strip=True))
    nums = [to_int(x) for x in re.findall(r"(?:^|\|\s*)(\d+)(?=\s*\|)", en_digits(text))]
    if len(nums) >= 3:
        return {
            "own_registered": nums[0],
            "coordinating_pilgrims": nums[1],
            "total_pilgrims": nums[2],
        }
    return None


def parse_people_section(box):
    people = []
    if not box:
        return people
    for item in box.select(".prp-empl-info-item"):
        name_el = item.select_one("h4")
        role_el = item.select_one("p")
        name = re.sub(r"\s+", " ", name_el.get_text(" ", strip=True)) if name_el else ""
        role = re.sub(r"\s+", " ", role_el.get_text(" ", strip=True)) if role_el else ""
        if name:
            people.append({"name": name, "role": role})
    return people


def parse_bank_info(soup):
    for h3 in soup.select("h3"):
        if "ব্যাংক একাউন্ট" in h3.get_text():
            card = h3.find_parent("div", class_="white-card-box")
            if not card:
                continue
            info = {}
            for item in card.select(".text-info-item"):
                lbl = item.select_one(".info-label-title")
                val = item.select_one("p")
                if lbl and val:
                    k = lbl.get_text(" ", strip=True)
                    v = re.sub(r"\s+", " ", val.get_text(" ", strip=True))
                    if "অ্যাকাউন্ট নাম" in k:
                        info["account_name"] = v
                    elif "অ্যাকাউন্ট নম্বর" in k:
                        info["account_number"] = v
                    elif "ব্যাংকের নাম" in k:
                        info["bank_name"] = v
                    elif "শাখার নাম" in k:
                        info["branch"] = v
                    elif "IBAN" in k:
                        info["iban"] = v
            return info or None
    return None


def fetch_json(session, url, params):
    r = get(session, url, params=params)
    return r.json()


def fetch_agency_detail(licence):
    s = thread_session()
    page = get(s, f"{BASE}agencies/{licence}")
    soup = BeautifulSoup(page.text, "html.parser")
    aid_el = soup.select_one("#agency_id")
    if not aid_el or not aid_el.get("value"):
        raise ValueError(f"Missing agency_id on {licence}")
    aid = aid_el["value"]

    tabs = []
    for li in soup.select(".tab-heading"):
        sid = li.get("session_id")
        if sid:
            label = re.sub(r"\s+", " ", li.get_text(" ", strip=True))
            m_year = re.search(r"20\d{2}", en_digits(label))
            short_label = f"Hajj {m_year.group()}" if m_year else label
            tabs.append({"label": short_label, "raw_label": label, "sid": sid})

    if not tabs:
        sid_el = soup.select_one("#session_id")
        if sid_el and sid_el.get("value"):
            tabs = [{"label": "Hajj 2027", "raw_label": "Hajj 2027", "sid": sid_el["value"]}]

    owners = parse_people_section(soup.select_one("#prp-owner-info"))
    staff = []
    for box in soup.select(".employee-info-content"):
        title = box.select_one("h3")
        if title and "কর্মকর্তা" in title.get_text():
            staff = parse_people_section(box)
            break
    bank_info = parse_bank_info(soup)

    sid0 = tabs[0]["sid"] if tabs else ""
    yearly_hajj = []
    yearly_prereg = []
    if sid0:
        raw_yr = fetch_json(s, CHART_URL, {"season_id": sid0, "agency_id": aid, "key": "AP_YEAR_WISE_PILGRIM"})
        if isinstance(raw_yr, list):
            for row in raw_yr:
                y_raw = str(row.get("year", ""))
                m_yr = re.search(r"20\d{2}", en_digits(y_raw))
                yearly_hajj.append({
                    "year_label": y_raw.strip(),
                    "year_num": int(m_yr.group()) if m_yr else None,
                    "pilgrims": int(row.get("total_pilgrim") or 0),
                })
            yearly_hajj.sort(key=lambda x: (x["year_num"] or 0, x["year_label"]))

        raw_pr = fetch_json(s, CHART_URL, {"season_id": sid0, "agency_id": aid, "key": "AP_YR_PR_REG_PILGRIM"})
        if isinstance(raw_pr, list):
            for row in raw_pr:
                y_raw = str(row.get("year", ""))
                m_yr = re.search(r"20\d{2}", en_digits(y_raw))
                yearly_prereg.append({
                    "year_label": y_raw.strip(),
                    "year_num": int(m_yr.group()) if m_yr else None,
                    "pilgrims": int(row.get("total_pilgrim") or 0),
                })
            yearly_prereg.sort(key=lambda x: (x["year_num"] or 0, x["year_label"]))

    packages = []
    lead_summary = None
    demographics = []

    for idx, tab in enumerate(tabs):
        sid = tab["sid"]
        season_name = tab["label"]
        if idx == 0:
            pkg_res = fetch_json(s, DOD_URL, {"key": "AP_HAJJ_PACKAGE", "SESSID": sid, "AGENCY_ID": aid})
            if isinstance(pkg_res, dict) and pkg_res.get("responseCode") == 1:
                packages = parse_packages(pkg_res.get("data", ""), season_name)
            lead_res = fetch_json(s, DOD_URL, {"key": "AP_LEAD_COORDINATE_PILGRIM", "SESSID": sid, "AGENCY_ID": aid})
            if isinstance(lead_res, dict) and lead_res.get("responseCode") == 1:
                lead_summary = parse_lead_summary(lead_res.get("data", ""))

        gen_res = fetch_json(s, CHART_URL, {"season_id": sid, "agency_id": aid, "key": "AP_GENDER_WISE"})
        if isinstance(gen_res, dict) and isinstance(gen_res.get("gender"), dict):
            g = gen_res["gender"]
            pct = gen_res.get("percentage") or {}
            male = int(g.get("male") or 0)
            female = int(g.get("female") or 0)
            if male or female:
                demographics.append({
                    "season": season_name,
                    "category": "gender",
                    "label": "Male",
                    "pilgrims": male,
                    "percentage": float(pct.get("male") or 0),
                })
                demographics.append({
                    "season": season_name,
                    "category": "gender",
                    "label": "Female",
                    "pilgrims": female,
                    "percentage": float(pct.get("female") or 0),
                })

        age_res = fetch_json(s, CHART_URL, {"season_id": sid, "agency_id": aid, "key": "AP_AGE_WISE_PILGRIM"})
        if isinstance(age_res, list):
            age_total = sum(int(x.get("total_pilgrim") or 0) for x in age_res)
            for row in age_res:
                raw_age = str(row.get("age_group", "")).strip()
                cnt = int(row.get("total_pilgrim") or 0)
                if raw_age and cnt:
                    demographics.append({
                        "season": season_name,
                        "category": "age",
                        "label": AGE_LABELS.get(raw_age, raw_age),
                        "pilgrims": cnt,
                        "percentage": round((cnt / age_total) * 100, 1) if age_total else None,
                    })

        div_res = fetch_json(s, CHART_URL, {"season_id": sid, "agency_id": aid, "key": "AP_DIVISION_PILGRIM"})
        if isinstance(div_res, list):
            div_total = sum(int(x.get("total_pilgrim") or 0) for x in div_res)
            for row in div_res:
                raw_div = str(row.get("division", "")).strip()
                cnt = int(row.get("total_pilgrim") or 0)
                if raw_div and cnt:
                    demographics.append({
                        "season": season_name,
                        "category": "division",
                        "label": DIVISION_LABELS.get(raw_div, raw_div),
                        "pilgrims": cnt,
                        "percentage": round((cnt / div_total) * 100, 1) if div_total else None,
                    })

        prof_res = fetch_json(s, CHART_URL, {"season_id": sid, "agency_id": aid, "key": "AP_PROF_WISE_PILGRIM"})
        if isinstance(prof_res, list):
            prof_total = sum(int(x.get("total_pilgrim") or 0) for x in prof_res)
            for row in prof_res:
                raw_prof = str(row.get("profession", "")).strip()
                cnt = int(row.get("total_pilgrim") or 0)
                if raw_prof and cnt:
                    demographics.append({
                        "season": season_name,
                        "category": "profession",
                        "label": raw_prof,
                        "pilgrims": cnt,
                        "percentage": round((cnt / prof_total) * 100, 1) if prof_total else None,
                    })

    primary_season = tabs[0]["label"] if tabs else "Hajj 2027"
    primary_gender = {
        d["label"]: d["pilgrims"]
        for d in demographics
        if d["season"] == primary_season and d["category"] == "gender"
    }
    prices = [p["price"] for p in packages if p["price"] is not None]

    return {
        "licence": licence,
        "season_label": primary_season,
        "min_package_price": min(prices) if prices else None,
        "package_count": len(packages),
        "male_pilgrims": primary_gender.get("Male", 0),
        "female_pilgrims": primary_gender.get("Female", 0),
        "total_historical_pilgrims": sum(y["pilgrims"] for y in yearly_hajj),
        "past_years_count": len(yearly_hajj),
        "lead_summary": lead_summary,
        "owners": owners,
        "staff_count": len(staff),
        "staff": staff,
        "bank_info": bank_info,
        "packages": packages,
        "yearly_hajj": yearly_hajj,
        "yearly_prereg": yearly_prereg,
        "demographics": demographics,
    }


def write_snapshot(path, data):
    staging = path.with_suffix(".tmp")
    staging.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    staging.replace(path)


def main():
    t0 = time.time()
    with make_session() as session:
        page = BeautifulSoup(get(session, DIRECTORY).content, "html.parser")
        label = page.select_one("#agencyPublishedList").get_text(" ", strip=True)
        season = re.search(r"\b20\d{2}\b", label.translate(DIGITS))
        if not season:
            raise ValueError("Could not identify the Hajj season from the official directory")
        season = int(season.group())
        active = agency_rows(session, ACTIVE, f"Active · Hajj {season}")
        prereg = agency_rows(session, PREREG, "Listed for pre-registration")
        agencies = sorted((prereg | active).values(), key=lambda row: row["licence"])
        archives = BeautifulSoup(get(session, ARCHIVE).json()["data"], "html.parser")
        notices = [
            {"title": item.get_text(" ", strip=True), "url": item.a["href"]}
            for item in archives.select("li")
            if item.a and item.a.get("href")
        ]

    licences = [a["licence"] for a in agencies]
    print(f"Fetching elaborate profiles for {len(licences)} agencies...")
    details_by_licence = {}
    errors = []

    with ThreadPoolExecutor(max_workers=12) as pool:
        future_map = {pool.submit(fetch_agency_detail, lic): lic for lic in licences}
        done = 0
        for future in as_completed(future_map):
            lic = future_map[future]
            done += 1
            try:
                details_by_licence[lic] = future.result()
            except Exception as exc:
                errors.append((lic, str(exc)))
                print(f"WARN {lic}: {exc}")
            if done % 100 == 0 or done == len(licences):
                print(f"  Progress: {done}/{len(licences)} ({time.time() - t0:.1f}s)")

    if errors:
        print(f"Retrying {len(errors)} failed agencies sequentially...")
        for lic, _ in errors[:]:
            try:
                details_by_licence[lic] = fetch_agency_detail(lic)
                errors = [e for e in errors if e[0] != lic]
            except Exception as exc:
                print(f"ERROR retry {lic}: {exc}")

    if errors:
        raise RuntimeError(f"Failed to fetch {len(errors)} agencies: {errors[:5]}")

    ordered_details = {lic: details_by_licence[lic] for lic in licences}
    for row in agencies:
        d = ordered_details[row["licence"]]
        row["min_price"] = d["min_package_price"]
        row["package_count"] = d["package_count"]
        row["male_pilgrims"] = d["male_pilgrims"]
        row["female_pilgrims"] = d["female_pilgrims"]
        row["past_pilgrims"] = d["total_historical_pilgrims"]
        row["past_years"] = d["past_years_count"]

    metadata = {
        "publisher": "Bangladesh Haj Management Portal",
        "source": DIRECTORY,
        "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "season": season,
        "count": len(agencies),
        "district_count": len({row["city"] for row in agencies if row["city"]}),
        "coverage": f"Every distinct licence in the portal's Hajj {season} active and pre-registration lists, including packages, historical Hajj stats, and gender/age demographics.",
        "feeds": [
            {"list": "Active agencies", "url": ACTIVE, "rows": len(active)},
            {"list": "Pre-registration agencies", "url": PREREG, "rows": len(prereg)},
        ],
        "archived_notices": notices,
        "address_scope": "Office area or address as published in the directory. The city field contains its district.",
        "licence_sha256": hashlib.sha256("\n".join(row["licence"] for row in agencies).encode()).hexdigest(),
    }

    OUTPUT.mkdir(parents=True, exist_ok=True)
    write_snapshot(OUTPUT / "agencies.json", agencies)
    write_snapshot(OUTPUT / "agency_details.json", ordered_details)
    write_snapshot(OUTPUT / "source.json", metadata)
    print(
        f"Imported {len(agencies)} agencies + elaborate stats across {metadata['district_count']} districts in {time.time() - t0:.1f}s."
    )


if __name__ == "__main__":
    main()
