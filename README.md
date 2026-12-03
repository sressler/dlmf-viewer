# DLMF Surface Viewer

A browser-based 3D viewer for exploring mathematical surfaces from the [NIST Digital Library of Mathematical Functions (DLMF)](https://dlmf.nist.gov/). Built with [Three.js](https://threejs.org/), it renders GLB/glTF models with DLMF-standard height-based coloring, phase visualization, clipping planes, and more.

![DLMF Surface Viewer showing a 3D mathematical surface with DLMF height-based coloring](images/dlmf-viewer-screenshot.png)

## [Live Demo](https://sressler.github.io/dlmf-viewer/dlmf_viewer.html)

## Quick Start

1. **Serve the files** with any local HTTP server (required for ES module imports):

   ```bash
   cd dlmfViewer
   python3 -m http.server 8765
   ```

2. **Open** `http://localhost:8765/dlmf_viewer.html` in your browser.

3. **Load models** using one of three methods:
   - Click **DLMF Library** to browse and select from the 189 included GLB files
   - **Drag and drop** GLB/glTF files onto the viewer
   - Click **browse** to select files from your filesystem

## Features

### Color Modes

| Mode | Description |
|------|-------------|
| **DLMF** | Height-based coloring matching the DLMF standard (blue at min, through cyan/green/yellow, to red at max) |
| **Quadrant** | Four-color phase mapping based on the complex argument: Blue (Q1), Green (Q2), Red (Q3), Yellow (Q4) |
| **Continuous** | Smooth continuous phase coloring cycling through the full hue spectrum |

### Clipping Planes

- Toggle clipping on any combination of X, Y, and Z axes
- **Intersect mode** draws the intersection curve directly on the surface with projected shadows on the bounding box walls
- **Clip mode** removes geometry on one side of the plane
- Flip the clipping direction with the arrow button
- Animate the clipping plane to sweep through the model

### Camera Views

- **Cardinal views**: Top, Bottom, Front, Back, Left, Right
- **Isometric views**: Front-Right, Front-Left, Back-Right, Back-Left
- Smooth animated transitions between viewpoints
- Orbit, zoom, and pan with mouse controls

### Multi-Model Layout

When multiple models are loaded, they are arranged in a 3D cube-like grid with uniform spacing so bounding boxes never overlap.

### Tour Mode

When two or more models are loaded, the **Tour** button appears in the controls bar. Clicking it starts an automated flythrough that:

- Animates the camera to a close-up isometric view of each model in sequence
- Pauses for one second at each model before moving to the next
- Returns to the overview after visiting all models
- Can be stopped mid-tour by clicking **Stop Tour**

![Tour demo showing camera flying between four DLMF surfaces](tour-demo.gif)

### Click-to-Rotate

When multiple models are loaded, individual models can be selected and rotated independently:

- **Click a model** to select it — the status bar shows its name and the cursor changes to a grab hand
- **Drag on the selected model** to rotate it around its own center (horizontal drag rotates around the Y axis, vertical drag rotates around the camera's right axis)
- The camera stays fixed while only the selected object rotates
- **Click empty space** or press **Escape** to deselect and return to normal orbit mode
- **Reset View** deselects the model and resets all rotations back to their original orientation

![Click-to-rotate demo showing an individual model being rotated](click-rotate-demo.gif)

### Additional Controls

- **Wireframe**: Toggle wireframe rendering
- **Examine rotation** (always on): drag to rotate models about their own centers in the direction of the mouse; release while moving to fling them into a spin that gradually slows to a stop
- **Background**: Adjust background brightness from black to white
- **Reset View**: Snap the camera back to fit all models
- **Clear All**: Remove all loaded models

### DLMF Library

The built-in library provides quick access to 189 pre-included GLB models organized by DLMF chapter (Chapters 4-36). Features include:

- Search/filter by filename (e.g. `08`, `F11`, `36-03`)
- Select individual models or use **Select All Visible** / **Deselect All**
- Multi-select and load in one click

### Model Info

Click the info button to view model metadata. For DLMF-referenced models (filenames like `04-03-F3`), click to open the corresponding figure on the DLMF website.

## Project Structure

```
dlmfViewer/
  dlmf_viewer.html       HTML shell (structure only)
  css/
    dlmf-viewer.css      All styles
  js/
    dlmf-viewer.js       Application logic (Three.js, UI, model loading)
  DLMFglb/               189 GLB model files from DLMF
```

## File Naming Convention

GLB files follow the DLMF naming pattern:

```
CC-SS-FN.glb
```

- `CC` = Chapter number (zero-padded)
- `SS` = Section number (zero-padded)
- `FN` = Figure number

For example, `04-03-F3.glb` is Chapter 4, Section 3, Figure 3, viewable at `https://dlmf.nist.gov/4.3.F3.mag`.

## Browser Requirements

- A modern browser with ES module and WebGL support (Chrome, Firefox, Safari, Edge)
- Must be served over HTTP (not opened as a `file://` URL) due to ES module imports

## Dependencies

All dependencies are loaded from CDN at runtime - no build step required:

- [Three.js v0.159.0](https://threejs.org/) (3D rendering)
- [Google Fonts](https://fonts.google.com/) (IBM Plex Mono, Playfair Display)

## Disclaimer

This software is provided "as is", without warranty of any kind, express or implied. It is an independent, unofficial project and is not endorsed by, affiliated with, or supported by the National Institute of Standards and Technology (NIST) or the Digital Library of Mathematical Functions (DLMF).

The 3D model files (GLB) included in this repository were derived from data published by NIST as part of the DLMF. All original mathematical content, figures, and associated data remain the intellectual property of NIST. Users should consult the [DLMF website](https://dlmf.nist.gov/) for authoritative information and terms of use.

This viewer is intended for educational and research purposes. The authors make no guarantees regarding the accuracy of the visualizations or their correspondence to the original DLMF figures.
