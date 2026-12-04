from json import dumps
from struct import Struct
import sqlite3
import osmium
import os
import sys

script_dir = os.path.dirname(os.path.abspath(__file__))
# One node of a compact access way: OSM id, lon, lat (NaN if not imported).
# endpoint_access.py reads the same layout.
ACCESS_NODE = Struct("<qdd")
NAN = float("nan")


def build_geo_store(pbf_path: str | None = None):
    print("initializing geo store ...")
    geo_folder = os.path.join(script_dir, "../geo")
    geo_store_path = os.path.join(geo_folder, "geo.db")
    pbf_path = pbf_path or os.path.join(geo_folder, "map.osm.pbf")
    db_con = sqlite3.connect(geo_store_path)
    __initialize_geo_store(db_con, pbf_path)
    db_con.close()


def __initialize_geo_store(db_con: sqlite3.Connection, pbf_path: str) -> None:
    print("creating nodes table")
    db_con.execute(
        """CREATE TABLE nodes (
            id INTEGER PRIMARY KEY ASC,
            lat FLOAT,
            lon FLOAT,
            tags VARCHAR
        );"""
    )
    print("creating ways table")
    db_con.execute(
        """CREATE TABLE ways (
            id INTEGER PRIMARY KEY ASC,
            node_list VARCHAR,
            tags VARCHAR
        );"""
    )
    print("creating node_to_ways table")
    db_con.execute(
        """CREATE TABLE node_to_ways (
            node_id INTEGER,
            way_id INTEGER,
            CONSTRAINT fk_node_id FOREIGN KEY (node_id) REFERENCES nodes(id),
            CONSTRAINT fk_way_id FOREIGN KEY (way_id) REFERENCES ways(id)
        );"""
    )
    handler = GeoStoreInitHandler(db_con)
    handler.apply_file(pbf_path)
    handler.finalize()
    # The route lookup needs both columns. Keep them in one covering index to
    # avoid a second, scattered table read for every matching node occurrence.
    # Build once after import instead of maintaining the indexes for every batch.
    db_con.execute(
        "CREATE INDEX node_to_ways_node_id ON node_to_ways (node_id, way_id)"
    )
    db_con.execute("CREATE INDEX node_to_ways_way_id ON node_to_ways (way_id)")
    # Endpoint access queries must not scan the regional node/way tables on
    # every request. Bounds include whole segments, even if both bounding
    # nodes are outside the small initial search box.
    db_con.execute(
        "CREATE VIRTUAL TABLE access_way_bounds USING rtree "
        "(id, min_lon, max_lon, min_lat, max_lat)"
    )
    db_con.execute(
        """INSERT INTO access_way_bounds
        SELECT w.id, MIN(n.lon), MAX(n.lon), MIN(n.lat), MAX(n.lat)
        FROM ways w
        JOIN node_to_ways nw ON nw.way_id = w.id
        JOIN nodes n ON n.id = nw.node_id
        WHERE json_extract(w.tags, '$.highway') IS NOT NULL
        GROUP BY w.id"""
    )
    db_con.commit()
    build_access_ways(db_con)
    print("done.")


def _spread(value):
    """Spread 24 bits to the even bits of a 48 bit number (Morton order)."""
    value &= 0xFFFFFF
    value = (value | value << 16) & 0x0000FFFF0000FFFF
    value = (value | value << 8) & 0x00FF00FF00FF00FF
    value = (value | value << 4) & 0x0F0F0F0F0F0F0F0F
    value = (value | value << 2) & 0x3333333333333333
    return (value | value << 1) & 0x5555555555555555


def spatial_key(lon, lat):
    """Nearby points get nearby keys (Z-order curve, ~2 m resolution)."""
    x = int((lon + 180) / 360 * 0xFFFFFF)
    y = int((lat + 90) / 180 * 0xFFFFFF)
    return _spread(x) | _spread(y) << 1


def build_access_ways(db_con: sqlite3.Connection) -> None:
    """Compact, spatially sorted copy of the highway ways for endpoint access.

    #55: on the 11.4 GB Bayern geo.db the access lookup over access_way_bounds,
    ways and nodes reads pages scattered over the whole file. Each row here
    carries its nodes (id and coordinates) and the tags of its tagged nodes,
    and the rows of one area lie next to each other. One small area of the
    file then answers the lookup. access_way_bounds stays for older code.
    """
    print("creating access_ways table")
    db_con.execute(
        """CREATE TEMP TABLE access_staging (
            sort_key INTEGER, way_id INTEGER, tags TEXT, nodes BLOB,
            node_tags TEXT, min_lon REAL, max_lon REAL, min_lat REAL, max_lat REAL
        )"""
    )
    batch = []

    def stage(way_id, tags, parts, tagged, lons, lats):
        if not lons:
            # Like access_way_bounds: no imported node, no position.
            return
        bounds = (min(lons), max(lons), min(lats), max(lats))
        key = spatial_key((bounds[0] + bounds[1]) / 2, (bounds[2] + bounds[3]) / 2)
        node_tags = "{" + ",".join(tagged) + "}" if tagged else None
        batch.append((key, way_id, tags, b"".join(parts), node_tags, *bounds))
        if len(batch) >= 5000:
            flush()

    def flush():
        db_con.executemany(
            "INSERT INTO temp.access_staging VALUES (?,?,?,?,?,?,?,?,?)", batch
        )
        batch.clear()

    # ways is the outer loop (json_each depends on it): the rows of one way
    # arrive together and in node order.
    rows = db_con.execute(
        """SELECT w.id, w.tags, j.value, n.lon, n.lat, n.tags
        FROM ways w, json_each(w.node_list) j
        LEFT JOIN nodes n ON n.id = j.value
        WHERE json_extract(w.tags, '$.highway') IS NOT NULL"""
    )
    current = None
    for way_id, tags, ref, lon, lat, node_tags in rows:
        if way_id != current:
            if current is not None:
                stage(current, way_tags, parts, tagged, lons, lats)
            current, way_tags, parts, tagged, lons, lats = way_id, tags, [], [], [], []
        if lon is None:
            parts.append(ACCESS_NODE.pack(ref, NAN, NAN))
            continue
        parts.append(ACCESS_NODE.pack(ref, lon, lat))
        lons.append(lon)
        lats.append(lat)
        if node_tags and node_tags != "{}":
            tagged.append(f'"{ref}":{node_tags}')
    if current is not None:
        stage(current, way_tags, parts, tagged, lons, lats)
    flush()

    db_con.execute(
        """CREATE TABLE access_ways (
            id INTEGER PRIMARY KEY,
            way_id INTEGER,
            tags VARCHAR,
            nodes BLOB,
            node_tags VARCHAR
        )"""
    )
    db_con.execute(
        "CREATE VIRTUAL TABLE access_way_index USING rtree "
        "(id, min_lon, max_lon, min_lat, max_lat)"
    )
    ways, index = [], []

    def write():
        db_con.executemany("INSERT INTO access_ways VALUES (?,?,?,?,?)", ways)
        db_con.executemany("INSERT INTO access_way_index VALUES (?,?,?,?,?)", index)
        ways.clear()
        index.clear()

    sorted_rows = db_con.execute(
        "SELECT way_id, tags, nodes, node_tags, min_lon, max_lon, min_lat, max_lat "
        "FROM temp.access_staging ORDER BY sort_key, way_id"
    )
    for row_id, (way_id, tags, nodes, node_tags, *bounds) in enumerate(sorted_rows, 1):
        ways.append((row_id, way_id, tags, nodes, node_tags))
        index.append((row_id, *bounds))
        if len(ways) >= 5000:
            write()
    write()
    db_con.execute("DROP TABLE temp.access_staging")
    db_con.commit()


class GeoStoreInitHandler(osmium.SimpleHandler):
    def __init__(self, db_con: sqlite3.Connection):
        super(GeoStoreInitHandler, self).__init__()
        self.__db_con = db_con
        self.__nodes_batch = []
        self.__node_to_way_batch = []
        self.__ways_batch = []

    def node(self, n):
        tags_str = dumps(dict([(tag.k, tag.v) for tag in n.tags]))
        self.__nodes_batch.append((n.id, n.location.lat, n.location.lon, tags_str))
        if len(self.__nodes_batch) >= 10000:
            print("n", end="", flush=True)
            cursor = self.__db_con.cursor()
            cursor.executemany(
                "INSERT INTO nodes (id, lat, lon, tags) VALUES (?, ?, ?, ?)",
                self.__nodes_batch,
            )
            self.__db_con.commit()
            self.__nodes_batch.clear()

    def way(self, w):
        for node in w.nodes:
            self.__node_to_way_batch.append((node.ref, w.id))
        node_list_str = dumps([node.ref for node in w.nodes])
        tags_str = dumps(dict([(tag.k, tag.v) for tag in w.tags]))
        self.__ways_batch.append((w.id, node_list_str, tags_str))
        if len(self.__ways_batch) >= 5000:
            print("w", end="", flush=True)
            cursor = self.__db_con.cursor()
            cursor.executemany(
                "INSERT INTO ways (id, node_list, tags) VALUES (?, ?, ?)",
                self.__ways_batch,
            )
            cursor.executemany(
                "INSERT INTO node_to_ways (node_id, way_id) VALUES (?, ?)",
                self.__node_to_way_batch,
            )
            self.__db_con.commit()
            self.__ways_batch.clear()
            self.__node_to_way_batch.clear()

    def finalize(self):
        cursor = self.__db_con.cursor()
        cursor.executemany(
            "INSERT INTO nodes (id, lat, lon, tags) VALUES (?, ?, ?, ?)",
            self.__nodes_batch,
        )
        cursor.executemany(
            "INSERT INTO ways (id, node_list, tags) VALUES (?, ?, ?)", self.__ways_batch
        )
        cursor.executemany(
            "INSERT INTO node_to_ways (node_id, way_id) VALUES (?, ?)",
            self.__node_to_way_batch,
        )
        self.__db_con.commit()
        self.__nodes_batch.clear()
        self.__ways_batch.clear()
        self.__node_to_way_batch.clear()


if __name__ == "__main__":
    print("building geostore ...")
    build_geo_store(sys.argv[1] if len(sys.argv) > 1 else None)
