"""Refresh the Bangladesh Hajj agency snapshot. Requires requests and beautifulsoup4.

Run: python -m pip install requests beautifulsoup4
     python scripts/import_agencies.py
"""

import hashlib
import json
import re
from datetime import datetime, timezone
from pathlib import Path

import requests
from bs4 import BeautifulSoup


BASE = "https://hajj.gov.bd/"
DIRECTORY = BASE + "agency-profile"
ACTIVE = BASE + "get-published-agency-list-api"
PREREG = BASE + "get-pre-reg-agency-list-api"
ARCHIVE = BASE + "get-punished-agency-list"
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


def district(address):
    if not address:
        return None
    last = address.rstrip(" ,").rsplit(",", 1)[-1].strip()
    if last in DISTRICTS:
        return DISTRICTS[last]
    place = re.sub(r"[-\s]*\d{4}\.?$|\.$", "", last).strip().casefold()
    return ENGLISH_DISTRICTS.get(place)


def get(session, url):
    response = session.get(url, timeout=(10, 90))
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
            "licence": licence, "name": name, "address": address, "city": district(address),
            "phone": phone.group(1).strip() if phone else None, "email": email,
            "source": source, "status": status,
        }
    return result


def write_snapshot(path, data):
    staging = path.with_suffix(".tmp")
    staging.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    staging.replace(path)


def main():
    with requests.Session() as session:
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
        notices = [{"title": item.get_text(" ", strip=True), "url": item.a["href"]}
                   for item in archives.select("li") if item.a and item.a.get("href")]
    metadata = {
        "publisher": "Bangladesh Haj Management Portal",
        "source": DIRECTORY,
        "imported_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "season": season,
        "count": len(agencies),
        "district_count": len({row["city"] for row in agencies if row["city"]}),
        "coverage": f"Every distinct licence in the portal's Hajj {season} active and pre-registration lists.",
        "feeds": [{"list": "Active agencies", "url": ACTIVE, "rows": len(active)},
                  {"list": "Pre-registration agencies", "url": PREREG, "rows": len(prereg)}],
        "archived_notices": notices,
        "address_scope": "Office area or address as published in the directory. The city field contains its district.",
        "licence_sha256": hashlib.sha256("\n".join(row["licence"] for row in agencies).encode()).hexdigest(),
    }
    OUTPUT.mkdir(parents=True, exist_ok=True)
    write_snapshot(OUTPUT / "agencies.json", agencies)
    write_snapshot(OUTPUT / "source.json", metadata)
    print(f"Imported {len(agencies)} unique agencies across {metadata['district_count']} districts for Hajj {season}.")


if __name__ == "__main__":
    main()
