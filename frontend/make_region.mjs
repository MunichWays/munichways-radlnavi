import * as fs from "fs";
import * as poly2geojson from 'polytogeojson';

// The routing area as public/region.json, from Geofabrik's outline (.poly) of
// the map region. The MunichWays app reads it from radlnavi.munichways.de to
// choose RadlNavi or BRouter, so it has to stay published.
const mapPoly = fs.readFileSync(process.argv[2] || "./map.poly");
fs.writeFileSync("./public/region.json", JSON.stringify(poly2geojson.default(mapPoly.toString("utf-8"))));
console.log("wrote public/region.json");
