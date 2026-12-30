# Prepares 190 real Portuguese receipts for the accuracy test. Usage: python -I import-public.py
# Source: "Dataset of personal invoices and receipts including annotation of relevant fields", Cruz and Castelli, 2022,
# https://doi.org/10.5281/zenodo.7213544, licence CC BY 4.0. Changed here: photos made smaller, labels put in this test's form.
# Needs 1_Images.zip and 2_Annotations_Json.zip in ../../out/accuracy/zenodo/. The files are data only: nothing in them is run or unpacked by name.
import datetime as dt, io, json, os, re, zipfile
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageOps
HERE = os.path.dirname(os.path.abspath(__file__)); OUT = os.path.join(HERE, "..", "..", "out", "accuracy"); SRC = os.path.join(OUT, "zenodo")

def amount(s):
    """Only figures with a clear decimal mark: some labels lost theirs ("187" for 1,87)."""
    return float(s.replace(",", ".")) if re.fullmatch(r"\d+[.,]\d{1,2}", s.strip()) else None
def day(s, taken):
    m = re.fullmatch(r"(\d{4})[-/](\d\d)[-/](\d\d)", s); d = re.fullmatch(r"(\d\d)[-/](\d\d)[-/](\d{2}|\d{4})", s)
    y, mo, da = m.groups() if m else (d[3] if len(d[3]) == 4 else "20" + d[3], d[2], d[1]) if d else (0, 0, 0)
    try: found = dt.date(int(y), int(mo), int(da))
    except ValueError: return None
    # Nobody photographs a receipt before the purchase, and these were all collected within about a year.
    return found.isoformat() if dt.timedelta(0) <= taken - found <= dt.timedelta(days=500) else None

labels, images = zipfile.ZipFile(os.path.join(SRC, "2_Annotations_Json.zip")), zipfile.ZipFile(os.path.join(SRC, "1_Images.zip")); docs, unsure = [], []
for n, name in enumerate(sorted(x for x in labels.namelist() if x.endswith(".txt")), 1):
    raw = labels.read(name); stem = name.split("/")[-1][:-4]
    try: j = json.loads(raw.decode("utf-8"))
    except UnicodeDecodeError: j = json.loads(raw.decode("cp1252"))
    taken = dt.date(int(stem[:4]), int(stem[4:6]), int(stem[6:8])); total, tax, date, shop = amount(j["total"]), amount(j["iva_amount"]), day(j["date"].strip(), taken), j["company"].strip()
    want = {"amount": total, "date": date, "supplier": shop if len(shop) > 1 and shop != "home" else None, "tax": tax if tax and total and tax <= total * .23 / 1.23 + .03 else None, "number": j["invoice_number"].strip() or None}
    unsure += [f"{stem} {k}: {j[f]!r}" for k, f in (("amount", "total"), ("date", "date"), ("supplier", "company"), ("tax", "iva_amount")) if want[k] is None]
    # A label that is missing or can't be right isn't scored. "seen" is the day the photo was taken, so that a receipt from 2020 isn't called old.
    docs.append({"id": f"P{n:03d}", "set": "public", "route": "photo", "group": "real receipt", "country": "PT", "subject": "", "from": "", "file": f"P{n:03d}.jpg", "source": stem, "seen": taken.isoformat(),
                 "want": {**{k: v for k, v in want.items() if v is not None}, "currency": "EUR", "type": "expense", "filed": True}})
os.makedirs(os.path.join(OUT, "public"), exist_ok=True)
def photo(d): # the same size and quality as the app sends, without the details a phone adds
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raws[d["id"]]))).convert("RGB"); im.thumbnail((3000, 3000)); im.save(os.path.join(OUT, "public", d["file"]), quality=90)
for i in range(0, len(docs), 24): # a few at a time, to spare the memory
    part = docs[i:i + 24]; raws = {d["id"]: images.read(f"1_Images/{d['source']}.jpg") for d in part}
    with ThreadPoolExecutor(4) as pool: list(pool.map(photo, part))
json.dump(docs, open(os.path.join(OUT, "public.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(docs), "receipts ready.", len(unsure), "labels left out:"); print("\n".join("  " + u for u in unsure))
