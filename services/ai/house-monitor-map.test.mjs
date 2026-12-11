import test from "node:test";
import assert from "node:assert/strict";
import { normalizeMonitor } from "./tasks/house-monitor-map.mjs";
import { normalize } from "./tasks/house-tinder.mjs";

const at = "2026-12-11T07:05:00.000Z";
const link = id => "https://www.rightmove.co.uk/properties/" + id;
const listing = (id, overrides={}) => ({
  id, url:link(id), channel:"sale", address:"Example Road, Woking", status:"available",
  price:950000, changeType:"new", ...overrides,
});
const map = rows => normalizeMonitor(rows, at);

test("the monitor keeps existing swipe IDs and all unique photos and plans", () => {
  const images = Array.from({length:57}, (_,i)=>"https://media.rightmove.co.uk/photo-" + i + ".jpg");
  const plans = images.slice(0,11);
  const row = listing("142", {
    url:"https://rightmove.co.uk/properties/142/?ref=example#details",
    latitude:"51.3038", longitude:"-0.6357", postcode:"GU24 0XX", outcode:"GU24",
    bedrooms:4, bathrooms:3, propertyType:"Detached", tenure:"FREEHOLD",
    description:"Full description", keyFeatures:["Garden","Parking"], agentName:"Example Agent",
    firstVisibleDate:"2025-09-01T15:00:00Z", addedOrReduced:"Reduced on 10/10/2025",
    sizeSqft:"1795", images:[...images, images[0], "javascript:bad", "https://bad:user@example.org/"],
    floorplans:plans.map(url=>({url})), nearestStations:[
      {name:"Example",distanceMiles:0.01,types:["LONDON_UNDERGROUND"]},
      {name:"Brookwood Station",unit:"miles",distance:0.1,types:["NATIONAL_TRAIN"]},
      {name:"Woking",distanceMiles:3.2,types:["NATIONAL_TRAIN"]},
    ],
  });
  const {listings:[home],unavailable} = map([row]);
  const legacy = normalize([{...row,url:link(row.id)}])[0];
  assert.equal(home.id,legacy.id);
  assert.equal(home.id,"www.rightmove.co.uk:142");
  assert.equal(home.url,link(row.id));
  assert.deepEqual(home.images,images);
  assert.deepEqual(home.floorplans,plans);
  assert.equal(legacy.images.length,36);
  assert.equal(legacy.floorplans.length,8);
  assert.equal(home.firstListedDate,"2025-09-01");
  assert.equal(home.lastReducedDate,"2025-10-10");
  assert.equal(home.listingDateIsMinimum,undefined);
  assert.equal(home.type,row.propertyType);
  assert.equal(home.agent,row.agentName);
  assert.equal(home.sizeSqFt,1795);
  assert.equal(home.longitude,-0.6357);
  assert.deepEqual(home.features,row.keyFeatures);
  for (const field of ["address","postcode","outcode","bedrooms","bathrooms","tenure","description","price"]) {
    assert.equal(home[field],row[field]);
  }
  assert.deepEqual(home.nearestRailStation,{name:"Brookwood",id:"9100BRKWOOD",source:"listing"});
  assert.equal(home.wokingStationMiles,3.2);
  assert.deepEqual(unavailable,[]);
});

test("a visibility reset after a reduction gives a minimum age, even on the same day", () => {
  const visible = "2026-12-11T02:00:00.000Z";
  const {listings} = map([
    listing(1,{firstVisibleDate:visible,addedOrReduced:"Reduced on 04/08/2026",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-08-04T23:07:00Z"}),
    listing(2,{firstVisibleDate:visible,addedOrReduced:"Reduced today",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-12-11 02:01:00 UTC"}),
    listing(3,{addedOrReduced:"Reduced on 9/4/2026"}),
    listing(4,{firstVisibleDate:visible,addedOrReduced:"Added on 08/04/2026",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-07-31T23:30:00Z"}),
    listing(5,{firstVisibleDate:visible,addedOrReduced:"Added on 11/12/2026",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-12-11"}),
  ]);
  const fields = h => [h.firstListedDate,h.listingDateIsMinimum,h.lastReducedDate];
  assert.deepEqual(listings.map(fields),[
    ["2026-08-04",true,"2026-08-04"],
    ["2026-12-11",true,"2026-12-11"],
    ["2026-04-09",true,"2026-04-09"],
    ["2026-04-08",undefined,"2026-08-01"],
    ["2026-12-11",undefined,"2026-12-11"],
  ]);
});

test("structured updates and explicit Added dates distinguish dates from age bounds", () => {
  const row = {firstVisibleDate:"2026-12-11 01:22:33 UTC",listingUpdateDate:"2026-04-03"};
  const {listings,unavailable} = map([
    listing(1,{...row,listingUpdateReason:"size_change"}),
    listing(2,{...row,listingUpdateReason:"price_increased"}),
    listing(3,{...row,listingUpdateReason:"new"}),
    listing(4,{...row,listingUpdateReason:"new",addedOrReduced:"Added on 02/04/2026"}),
    listing(5,{...row,listingUpdateReason:"size_change",firstVisibleDate:"2026-01-09"}),
    listing(6,{...row,listingUpdateReason:"price_reduced",status:"sold_stc"}),
  ]);
  const fields = h => [h.firstListedDate,h.listingDateIsMinimum,h.lastReducedDate];
  assert.deepEqual(listings.map(fields),[
    ["2026-04-03",true,undefined],
    ["2026-04-03",true,undefined],
    ["2026-04-03",undefined,undefined],
    ["2026-04-02",undefined,undefined],
    ["2026-01-09",undefined,undefined],
  ]);
  assert.deepEqual(fields(unavailable[0]),["2026-04-03",true,"2026-04-03"]);
});

test("invalid, future or undated events cannot invent listing or reduction dates", () => {
  const {listings} = map([
    listing(1,{addedOrReduced:"Reduced on 31/02/2026",firstVisibleDate:"2026-02-29T01:00:00Z",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-08-01T24:00:00Z"}),
    listing(2,{addedOrReduced:"Added on 12/12/2026",firstVisibleDate:"2026-12-12",
      listingUpdateReason:"price_reduced",listingUpdateDate:"2026-12-12T00:00:00Z"}),
    listing(3,{changeType:"price_reduced",previousPrice:1000000,addedOrReduced:"Reduced yesterday"}),
    listing(4,{firstVisibleDate:"2026-01-01T12:00:00",listingUpdateDate:"2026-01-01"}),
    listing(5,{addedOrReduced:"Added on 01/01/1800",listingUpdateReason:"unknown",listingUpdateDate:"2026-01-01"}),
  ]);
  for (const h of listings) {
    assert.equal(h.firstListedDate,null);
    assert.equal(h.listingDateIsMinimum,undefined);
    assert.equal(h.lastReducedDate,undefined);
  }
  const {listings:[summer]} = normalizeMonitor([listing(6,{firstVisibleDate:"2026-05-01T23:30:00Z",
    addedOrReduced:"Reduced on 03/05/2026"})],"2026-05-01T23:31:00Z");
  assert.equal(summer.firstListedDate,"2026-05-02");
  assert.equal(summer.lastReducedDate,undefined);
});

test("missing optional details use only supported fallbacks", () => {
  const image="https://media.rightmove.co.uk/front.jpg";
  const row = listing(25, {sizeSqm:200,latitude:51.3392,longitude:-0.5055,summary:"Example",
    mainImage:image, nearestStations:[{name:"Woking Station",distance:1,unit:"km"}]});
  const {listings:[home]} = map([row]);
  assert.ok(Math.abs(home.sizeSqFt - 2152.782)<0.001);
  assert.equal(home.nearestRailStation.source,"naptan");
  assert.equal(home.wokingStationMiles,null);
  assert.deepEqual(home.images,[image]);
  assert.equal(home.description,"Example");
  assert.deepEqual(home.floorplans,[]);
});

test("explicit status, verified delisting and unconfirmed absence remain distinct", () => {
  const rows = [
    {id:1,status:"sold_stc"}, {id:2,status:"under_offer"}, {id:3,status:"reserved"},
    {id:4,status:"removed",removalVerified:true}, {id:5,changeType:"removed",removalVerified:false},
    {id:6,status:"removed"}, {id:7,changeType:"removed",removalVerified:true,removalReason:"delisted"},
    listing(8,{price:849999}),listing(9,{price:1300001}),
    listing(10,{price:850000}), listing(11,{price:1300000,channel:"commercial-sale"}),
  ];
  const snap = map(rows);
  assert.deepEqual(snap.unavailable,["sold_stc","under_offer","reserved","off_market","missing",
    "missing","off_market","missing","missing"].map((status,i)=>({id:"www.rightmove.co.uk:"+(i+1),status,inSearch:![5,7].includes(i+1)})));
  assert.deepEqual(snap.listings.map(p=>p.price),[850000,1300000]);
  assert.equal(snap.listings.length + snap.unavailable.length,rows.length);
});

test("a change reports the signed difference in GBP with the observation time", () => {
  const {listings} = map([
    listing(1,{previousPrice:"1000000",changeType:"price_reduced"}),
    listing(2,{previousPrice:925000,changeType:"price_increased"}),
    listing(3,{previousPrice:975000,changeType:"new"}),
    listing(4,{previousPrice:950000,changeType:"status_changed"}),
    listing(5,{previousPrice:null,changeType:"unchanged"}),
  ]);
  assert.equal(listings[0].previousPrice,1000000);
  assert.equal(listings[0].priceChange,-50000);
  assert.equal(listings[0].priceChangedAt,at);
  assert.equal(listings[1].priceChange,25000);
  for (const row of listings.slice(2)) assert.equal(row.priceChangedAt,undefined);
});

test("a corrupt or conflicting row rejects the whole batch without including its data in errors", () => {
  for (const row of [null, {}, listing("not-an-id"),listing(2, {status:"unrecognised"}),
    listing(2,{price:null}),listing(2,{price:true}),listing(2,{currency:"EUR"}),
    listing(2,{channel:"rent"}), listing(2,{address:""}), listing(2,{url:link(3)}),
    listing(2,{url:"https://www.rightmove.co.uk.evil.example/properties/2?secret=foo"}),
    listing(2,{url:"javascript:bad"}), listing(1), {id:1,status:"sold_stc"}]) {
    assert.throws(()=>map([listing(1),row]),e=>e.status===502&&!/secret|Example Road|evil/i.test(e.message));
  }
  assert.throws(()=>normalizeMonitor([listing(1)],"invalid"),e=>e.status===502);
  assert.throws(()=>map({}),e=>e.status===502);
});

test("empty changes and scans over 1,000 rows retain the exact input count", () => {
  assert.deepEqual(map([]),{listings:[],unavailable:[]});
  const rows = Array.from({length:1234},(_,i)=>listing(i+1,{status:i%3?"available":"sold_stc"}));
  const result=map(rows);
  assert.equal(result.listings.length,822);
  assert.equal(result.unavailable.length,412);
  assert.equal(result.listings.at(-1).id,"www.rightmove.co.uk:1233");
});

test("a name and distance alone resolve an indexed station from the monitor", () => {
  const { listings:[home] } = map([listing(71, {
    nearestStations:[{name:"West Byfleet Station", distanceMiles:0.16}]
  })]);
  assert.equal(home.nearestRailStation.name, "West Byfleet");
  assert.equal(home.nearestRailStation.source, "listing");
});
