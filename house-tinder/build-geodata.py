"""Build a small public OS Open Names index, without sending any listing data."""
import csv, io, json, math, pathlib, re, tempfile, unicodedata, urllib.request, urllib.parse, zipfile
from datetime import datetime, timezone

API = "https://api.os.uk/downloads/v1/products"
# Woking station, WGS84 51.318469,-0.556960 transformed to EPSG:27700.
EAST, NORTH = 500660, 158695
RADIUS = 12 * 1609.344
ROOT = pathlib.Path(__file__).resolve().parent

def fetch_json(url):
    with urllib.request.urlopen(url, timeout=45) as response:
        return json.load(response)

def norm(s):
    s = unicodedata.normalize("NFKD", s)
    s = "".join(ch for ch in s if not unicodedata.combining(ch)).lower().replace("'", "").replace("’", "")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()

def get_download():
    products = fetch_json(API)
    product = next(p for p in products if norm(p["name"]) in ("os open names","open names"))
    downloads = fetch_json(API + "/" + urllib.parse.quote(product["id"], safe="") + "/downloads")
    candidates = [d for d in downloads if "csv" in str(d.get("format","")).lower() and d.get("area") == "GB"]
    if not candidates:
        candidates = [d for d in downloads if "csv" in str(d.get("format","")).lower() and "gb" in str(d.get("fileName","")).lower()]
    if len(candidates) != 1:
        raise ValueError("Could not identify unique GB CSV download")
    url = candidates[0]["url"]
    if urllib.parse.urlparse(url).scheme != "https":
        raise ValueError("Download is not HTTPS")
    return url, product.get("version","unknown")

def build(archive):
    roads, postcodes = {}, {}
    members = archive.namelist()
    header = next(n for n in members if n.lower().endswith(".csv") and "header" in n.lower())
    with archive.open(header) as file:
        fields = next(csv.reader(io.TextIOWrapper(file, encoding="utf-8-sig")))
    fields = [s.strip().lower() for s in fields]
    required = ["name1","local_type","geometry_x","geometry_y","populated_place","postcode_district"]
    if not all(s in fields for s in required):
        raise ValueError("Unexpected OS header: " + repr(fields))
    idx = {s:fields.index(s) for s in required}
    # SU and TQ are the two 100 km grid squares spanning the lookup area.
    tiles = [n for n in members if re.fullmatch(r"(?:SU|TQ)\d{2}\.csv",pathlib.PurePosixPath(n).name,re.I)]
    if not tiles:
        raise ValueError("No SU/TQ CSV tiles")
    for name in tiles:
        with archive.open(name) as file:
            for row in csv.reader(io.TextIOWrapper(file, encoding="utf-8-sig", newline="")):
                if len(row)<len(fields): continue
                kind = row[idx["local_type"]].strip().lower()
                if kind not in ("named road","postcode"): continue
                try:
                    distance = math.hypot(float(row[idx["geometry_x"]])-EAST,float(row[idx["geometry_y"]])-NORTH)
                except ValueError:
                    continue
                if not math.isfinite(distance) or distance > RADIUS: continue
                miles = round(distance/1609.344,3)
                label = row[idx["name1"]]
                if kind == "postcode":
                    key = re.sub(r"\s+","",label).upper()
                    if re.fullmatch(r"[A-Z]{1,2}\d[A-Z\d]?\d[A-Z]{2}",key):
                        postcodes[key] = miles
                else:
                    key = norm(label)
                    if not key: continue
                    record = [miles,row[idx["populated_place"]],row[idx["postcode_district"]].upper()]
                    values=roads.setdefault(key,[])
                    if record not in values: values.append(record)
    if len(roads)<1000 or len(postcodes)<1000:
        raise ValueError(f"Unexpectedly sparse data: {len(roads)} roads, {len(postcodes)} postcodes")
    return roads,postcodes

def main():
    url,version=get_download()
    with tempfile.TemporaryDirectory() as temp:
        path=pathlib.Path(temp)/"opennames.zip"
        with urllib.request.urlopen(url, timeout=120) as response,path.open("wb") as file:
            total=0
            while chunk:=response.read(1024*1024):
                total+=len(chunk)
                if total>300*1024*1024: raise ValueError("Download too large")
                file.write(chunk)
        with zipfile.ZipFile(path) as archive:
            roads,postcodes=build(archive)
    output={"version":1,"source":"OS Open Names","sourceVersion":str(version),"generated":datetime.now(timezone.utc).date().isoformat(),"attribution":"Contains OS data © Crown copyright and database rights "+str(datetime.now(timezone.utc).year),"roads":roads,"postcodes":postcodes}
    destination=ROOT/"woking-geodata.json"
    destination.write_text(json.dumps(output,ensure_ascii=False,separators=(",",":"),sort_keys=True)+"\n",encoding="utf-8")
    print(f"{len(roads)} road names, {len(postcodes)} postcodes; {destination.stat().st_size:,} bytes")

if __name__=="__main__": main()
