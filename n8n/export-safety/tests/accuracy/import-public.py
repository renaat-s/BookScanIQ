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

# Published labels that the photo itself contradicts, corrected by looking at each receipt the system disagreed with (one tax was worked out
# from the two readings). Most were totals taken from the wrong line, or the tax of only one of several rates. Three are credit notes.
CORRECT = {
 "20210213_141211": dict(tax=3.11),
 "20210215_162230": dict(tax=3.69),
 "20210215_163346": dict(tax=7.88),
 "20210215_163426": dict(date='2020-12-08'),
 "20210215_163646": dict(date='2020-11-28'),
 "20210215_164706": dict(type='income'),
 "20210215_165051": dict(amount=3.99),
 "20210215_165220": dict(type='income'),
 "20210215_165304": dict(amount=23.62),
 "20210215_170023": dict(tax=1.86),
 "20210215_170051": dict(amount=5.5, tax=0.5),
 "20210215_172521": dict(amount=13.3, tax=1.54),
 "20210215_172611": dict(tax=1.26),
 "20210215_172656": dict(amount=8.39),
 "20210215_172714": dict(amount=10.44),
 "20210215_172736": dict(tax=4.56),
 "20210215_172835": dict(tax=1.33),
 "20210215_172913": dict(amount=2.5, tax=0.18),
 "20210217_033550": dict(tax=4.14),
 "20210217_033607": dict(tax=8.72),
 "20210316_210935": dict(type='income'),
 "20210316_213739": dict(tax=1.77),
 "20210508_235855": dict(tax=2.46),
 "20210509_000149": dict(tax=0.56),
 "20210509_000411": dict(tax=1.04),
 "20210509_000548": dict(tax=0.81),
 "20210509_000657": dict(tax=0.25),
 "20210509_000858": dict(tax=0.13),
 "20210509_001102": dict(tax=0.84),
 "20210509_002109": dict(tax=1.32),
 "20210509_002158": dict(tax=0.16),
 "20210509_002320": dict(tax=10.31),
 "20210509_002708": dict(tax=2.41)
}
# Receipts often print a brand and the company behind it. Either is a right answer.
COMPANY = {"tiger": "Tiger Portugal", "tiger portugal": "Flying Tiger", "ores": "Freixo", "leroy": "BCM Bricolage", "fotosport": "Jmrc", "wells": "Pharmacontinente", "brico marche": "Brico Taveiro", "auchan": "Auchan"}

labels, images = zipfile.ZipFile(os.path.join(SRC, "2_Annotations_Json.zip")), zipfile.ZipFile(os.path.join(SRC, "1_Images.zip")); docs, unsure = [], []
for n, name in enumerate(sorted(x for x in labels.namelist() if x.endswith(".txt")), 1):
    raw = labels.read(name); stem = name.split("/")[-1][:-4]
    try: j = json.loads(raw.decode("utf-8"))
    except UnicodeDecodeError: j = json.loads(raw.decode("cp1252"))
    taken = dt.date(int(stem[:4]), int(stem[4:6]), int(stem[6:8])); total, tax, date, shop = amount(j["total"]), amount(j["iva_amount"]), day(j["date"].strip(), taken), j["company"].strip()
    want = {"amount": total, "date": date, "supplier": shop if len(shop) > 1 and shop != "home" else None, "tax": tax if tax and total and tax <= total * .23 / 1.23 + .03 else None, "number": j["invoice_number"].strip() or None}
    unsure += [f"{stem} {k}: {j[f]!r}" for k, f in (("amount", "total"), ("date", "date"), ("supplier", "company"), ("tax", "iva_amount")) if want[k] is None]
    also = [v for k, v in COMPANY.items() if k in shop.lower()]
    # A label that is missing or can't be right isn't scored. "seen" is the day the photo was taken, so that a receipt from 2020 isn't called old.
    docs.append({"id": f"P{n:03d}", "set": "public", "route": "photo", "group": "real receipt", "country": "PT", "subject": "", "from": "", "file": f"P{n:03d}.jpg", "source": stem, "seen": taken.isoformat(),
                 "want": {**{k: v for k, v in want.items() if v is not None}, "currency": "EUR", "type": "expense", "filed": True, **({"also_supplier": also[-1]} if also else {}), **CORRECT.get(stem, {})}})
os.makedirs(os.path.join(OUT, "public"), exist_ok=True)
def photo(d): # the same size and quality as the app sends, without the details a phone adds
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raws[d["id"]]))).convert("RGB"); im.thumbnail((3000, 3000)); im.save(os.path.join(OUT, "public", d["file"]), quality=90)
for i in range(0, len(docs), 24): # a few at a time, to spare the memory
    part = docs[i:i + 24]; raws = {d["id"]: images.read(f"1_Images/{d['source']}.jpg") for d in part}
    with ThreadPoolExecutor(4) as pool: list(pool.map(photo, part))
json.dump(docs, open(os.path.join(OUT, "public.json"), "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(len(docs), "receipts ready.", len(unsure), "labels left out:"); print("\n".join("  " + u for u in unsure))
