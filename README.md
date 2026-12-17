# Borderless

Find 197 countries on a world map with no internal borders. Open [index.html](index.html) from a local checkout in a modern browser. There is no build step, server, account or network connection required.

## Play

- Click or tap the named country once. A correct answer turns green. A miss reveals the target in coral.
- Use the wheel or pinch to zoom. Drag to pan. The map controls also work with `+`, `-`, the arrow keys and `Home`.
- **Skip** or `S` moves the current country to the back of the queue without a penalty.
- The clock starts with the first guess or skip. Opening help or switching tabs pauses it.
- **End game** shows results without counting unplayed countries as misses. **Retry missed** starts a shorter round with just the misses. Completed world rounds have a personal best stored in the browser, ranked by score and then time.

## How the shuffle works

[game.js](game.js) sorts the countries from largest to smallest by approximate land area. Each country gets an independent random offset of up to a quarter of the deck in either direction. Sorting again by these adjusted ranks gives a fresh sequence without fixed groups or duplicates. In a full round, the offset is about ±49 places. This is a change to the sort key, so the final position can move farther.

## Map and assets

The set covers 193 UN members, Palestine, Vatican City, Kosovo and Taiwan. The map uses a Robinson projection. [Natural Earth Admin 0, 1:10m, with lakes removed](https://www.naturalearthdata.com/downloads/10m-cultural-vectors/10m-admin-0-countries/) supplies the [public-domain geography](https://www.naturalearthdata.com/about/terms-of-use/). The shapes are simplified for play. Unlisted territories can appear as land without a separate prompt. Small targets get limited extra click or tap room that shrinks as you zoom in.

The background uses a merged land shape, so neither antialiasing nor hovering can reveal unanswered borders. The game tests guesses against separate country paths and paints answered countries on a second canvas. The area calculation uses the unprojected shapes on the WGS84 ellipsoid.

- [Outfit](https://github.com/Outfitio/Outfit-Fonts) from `@fontsource-variable/outfit` 5.3.1, [SIL Open Font License](assets/outfit-LICENSE.txt).
- [Country Flag Icons](https://github.com/catamphetamine/country-flag-icons) 1.6.20, [MIT license](assets/flags-LICENSE.txt). The stylesheet includes only the 197 flags used by the game.

## Development

Run the game logic and dataset checks with Node.js 22 or later.

```sh
node tests/game.test.js
```

The optional browser checks use a local installation of Google Chrome. They exercise input, scoring, retries, the timer, all 197 target positions and touch controls.

```sh
npm install --no-save --no-package-lock playwright-core@1.66.0
node tests/browser.cjs
```

To generate and test a self-contained offline copy, run the following from the repository root.

```sh
node scripts/standalone.mjs
node tests/browser.cjs Borderless.html
```

The prebuilt [world data](assets/world.js) is checked in. To regenerate it from Natural Earth 5.1.1, use Python with GeoPandas 1.1, Shapely 2.1, PyProj 3.7 and Pyogrio 0.12 in your environment.

```sh
curl -fL https://naturalearth.s3.amazonaws.com/10m_cultural/ne_10m_admin_0_countries_lakes.zip -o /tmp/countries.zip
python3 scripts/build_map.py /tmp/countries.zip
```
