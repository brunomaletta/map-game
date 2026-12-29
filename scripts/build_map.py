"""Bake Natural Earth's 1:10m Admin 0 (without lakes) into globe geometry."""

import json
import sys
import subprocess
from pathlib import Path

import geopandas as gpd
import shapely as geo
from shapely.geometry import mapping
from pyproj import Geod

ROOT = Path(__file__).resolve().parents[1]
# Include the two observer states, Kosovo and Western Sahara in the world deck.
EXTRA = "CHN ISR PSX FRA KOS FIN DNK NLD GBR USA VAT AUS NZL SAH".split()
# Explicit game groupings take precedence over Natural Earth's links.
GROUPS = {
    "SOM": ["SOL"], "CYP": ["CYN", "CNM", "ESB", "WSB"], "CHN": ["HKG", "MAC", "TWN"], "DNK": ["GRL"],
    "FIN": ["ALD"], "KAZ": ["KAB"], "CUB": ["USG"],
}
NAMES = {
    "CN": "China", "CZ": "Czechia", "US": "United States", "FM": "Micronesia",
    "CI": "Côte d’Ivoire", "CV": "Cabo Verde", "TL": "Timor-Leste",
}
REGIONS = {
    "Northern Africa": "North Africa", "Western Africa": "West Africa",
    "Middle Africa": "Central Africa", "Eastern Africa": "East Africa",
    "Southern Africa": "Southern Africa", "Western Asia": "West Asia",
    "Central Asia": "Central Asia", "Eastern Asia": "East Asia",
    "Southern Asia": "South Asia", "South-Eastern Asia": "Southeast Asia",
    "Northern Europe": "Northern Europe", "Eastern Europe": "Eastern Europe",
    "Southern Europe": "Southern Europe", "Western Europe": "Western Europe",
}
ELLIPSOID = Geod(ellps="WGS84")
# The original label positions land in Kasba Lake and the Rincón del
# Bonete reservoir when the detailed inland-water layer is enabled.
LAND_FOCUS = {"CA": [-102.1, 59.75], "UY": [-56.1, -33.12]}


def playable_groups(source):
    """Match unprompted territories to a single existing country by SOV_A3."""
    groups = {}
    owners = {}
    assigned = {code for parts in GROUPS.values() for code in parts}
    for code, row in source.iterrows():
        if code in assigned:
            continue
        if code in EXTRA or row.TYPE in ("Sovereign country", "Sovereignty"):
            groups[code] = [code, *GROUPS.get(code, [])]
            owners.setdefault(row.SOV_A3, []).append(code)

    # Two playable countries can share a sovereignty code. Keep both
    # prompts independent and leave ambiguous territory links unassigned.
    for code, sovereign in source.SOV_A3.items():
        if code in groups or code in assigned:
            continue
        candidates = owners.get(sovereign, [])
        if len(candidates) == 1:
            groups[candidates[0]].append(code)
    return groups


def tile_shapes(regions):
    """Partition each level so the renderer can skip off-screen geometry."""
    cells = []
    shapes = list(regions.values())
    keys = list(regions)
    tree = geo.STRtree(shapes)
    # Keep cells under ten degrees and avoid cutting exactly along
    # whole-degree borders, which would split their two owners across tiles.
    meridians = [360 * i / 37 - 180 for i in range(38)]
    parallels = [180 * i / 19 - 90 for i in range(20)]
    for west, east in zip(meridians, meridians[1:]):
        for south, north in zip(parallels, parallels[1:]):
            box = geo.box(west, south, east, north)
            clipped = {}
            for i in sorted(tree.query(box)):
                cut = geo.intersection(shapes[i], box)
                parts = [p for p in geo.get_parts(cut) if p.geom_type == "Polygon" and p.area]
                if parts:
                    clipped[keys[i]] = geo.MultiPolygon(parts)
            if clipped:
                cells.append(([(west + east) / 2, (south + north) / 2], clipped))
    return cells


def main(archive, disputed):
    source = gpd.read_file(archive).set_index("ADM0_A3")
    shapes = source.geometry.make_valid()
    # Admin 0 puts the coastal portion of Western Sahara inside MAR. Move
    # that exact polygon to SAH before measuring area or simplifying borders.
    claims = gpd.read_file(disputed)
    coast = claims.loc[claims.BRK_A3 == "B19", "geometry"].item()
    assert shapes["MAR"].covers(coast)
    shapes["MAR"] = shapes["MAR"].difference(coast)
    shapes["SAH"] = geo.coverage_union(shapes["SAH"], coast)
    assert geo.coverage_is_valid(shapes.values)
    land = geo.coverage_union_all(shapes.values)
    islands = geo.STRtree(geo.get_parts(land))
    countries, groups = [], {}
    for code, codes in playable_groups(source).items():
        row = source.loc[code]
        iso = row.ISO_A2_EH
        groups[iso] = codes
        # Rank by geodesic area before any simplification.
        parts = geo.get_parts(geo.coverage_union_all(shapes.loc[codes].values))
        area = sum(abs(ELLIPSOID.geometry_area_perimeter(p)[0]) for p in parts) / 1e6
        main_part = max(geo.get_parts(shapes[code]), key=lambda p: p.area)
        circle = geo.maximum_inscribed_circle(main_part, tolerance=.0001)
        focus = circle.coords[0]
        # Use the subregions for Africa, Asia and Europe, including island nations.
        # The game's Middle East group includes Iran.
        region = "West Asia" if iso == "IR" else REGIONS.get(row.SUBREGION, row.CONTINENT)
        # Keep Mexico with Canada and the US. The isthmus and the Caribbean
        # islands are separate challenges in the game.
        if iso != "MX" and row.SUBREGION in ("Central America", "Caribbean"):
            region = row.SUBREGION
        country = dict(id=iso, name=NAMES.get(iso, row.NAME_EN), region=region, area=round(area, 2),
                       focus=LAND_FOCUS.get(iso, [round(v, 6) for v in focus]))
        # Keep a minimum visible size for tiny island nations. Never mark an
        # inland country or a state that shares its main landmass with others.
        if circle.length < 2:
            index, = islands.query(geo.Point(focus), predicate="within")
            if islands.geometries[index].equals(main_part):
                country["islandRadius"] = round(circle.length, 5)
        countries.append(country)
    assert len(countries) == len(groups) == 197
    countries.sort(key=lambda c: -c["area"])
    # Keep non-playable areas on the globe, including Antarctica.
    grouped = {code for codes in groups.values() for code in codes}
    groups.update({code: [code] for code in source.index if code not in grouped})

    # Shared edges are simplified once across all features at each scale.
    # D3 expects clockwise exterior rings for spherical polygons.
    levels = []
    for tolerance, minimum in [(.32, .08), (.065, .0015), (.007, 0)]:
        # Keep the largest part of each territory before grouping. Otherwise
        # small islands can vanish at lower detail when attached to a mainland.
        simplified = {}
        for code, shape in zip(source.index, geo.coverage_simplify(shapes.values, tolerance)):
            parts = geo.get_parts(shape)
            largest = max(parts, key=lambda p: p.area)
            keep = [p for p in parts if p.area > minimum or p is largest]
            simplified[code] = geo.MultiPolygon(keep)
        regions = {key: geo.coverage_union_all([simplified[c] for c in codes])
                   for key, codes in groups.items()}
        tiles = []
        for center, pieces in tile_shapes(regions):
            features = []
            for key, part in pieces.items():
                shape = geo.orient_polygons(part, exterior_cw=True)
                features.append(dict(type="Feature", id=key, geometry=mapping(shape)))
            tiles.append(dict(center=center, regions=dict(type="FeatureCollection", features=features)))
        levels.append(tiles)

    subprocess.run(["node", ROOT / "scripts/pack_map.cjs"], check=True, text=True,
                   input=json.dumps(dict(countries=countries, levels=levels)))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
