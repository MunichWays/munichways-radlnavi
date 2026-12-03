from json import dumps
import sqlite3
import osmium
import os
import sys

script_dir = os.path.dirname(os.path.abspath(__file__))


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
    print("done.")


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
