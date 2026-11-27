# From Paint to Parts

Split a painted 3MF into closed parts in your browser. The workbench lets you inspect an exploded or assembled view and export a ZIP containing a multi-object 3MF and individual binary STL files.

## Development

Use Node.js 24 and npm.

```sh
npm ci
npm run dev
npm test
npm run build
```

## Supported models

The splitter reads solid per-face 3MF colors and base materials, as well as slicer filament paint encoded in `paint_color` or `mmu_segmentation`. The importer accepts archives up to 100 MiB and up to 500,000 triangles across the build after paint subdivision. The model must have at least two colors and each mesh needs a consistently wound, closed surface.

A single flat boundary between two color regions can define a flat joint, including on some concave shells. Other painted shells need a common interior point visible from their exterior triangles. Internal cavities, overlapping shells, gradients, and textures are outside the scope of this beta.

The split preserves the original exterior triangles and uses shared surfaces with zero clearance. The assembled 3MF and all STLs use the original placement in millimeters. Check printability and add any necessary clearance in your own tooling before printing.

## Windows desktop app

Download and run the x64 installer from [GitHub Releases](https://github.com/antoiineduch-rgb/colorseparator/releases). It works offline. The beta installer is unsigned, so Windows may show a SmartScreen prompt.

To build the installer on Windows with Node.js 24:

```sh
npm ci
npm test
npm run build:windows
```

The installer is written to `release/`. Run `npm run desktop` to launch the desktop app from source. The GitHub **Windows installer** workflow also builds the installer on Windows and stores it as a downloadable artifact.
