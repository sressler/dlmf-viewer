import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

// Make THREE available globally
window.THREE = THREE;

(function(){
  var scene,camera,renderer,oc,gltfLoader;
  var loadedModels=[];
  var wireframeOn=false,colorMode='dlmf';
  var focusedModel=null; // currently focused model entry, or null for global view
  var raycaster=new THREE.Raycaster();
  var mouseVec=new THREE.Vector2();
  var bboxHelper=null,bboxLineHelper=null,axesGroup=null;
  var ANIM_SPEED=0.3;
  var clipPlaneX = new THREE.Plane(new THREE.Vector3(-1,0,0),0);
  var clipPlaneY = new THREE.Plane(new THREE.Vector3(0,-1,0),0);
  var clipPlaneZ = new THREE.Plane(new THREE.Vector3(0,0,-1),0);
  var clipState={x:{enabled:false,value:0,flipped:false,min:0,max:0,animating:false,animT:0,animDir:1,plane:clipPlaneX},
                 y:{enabled:false,value:0,flipped:false,min:0,max:0,animating:false,animT:0,animDir:1,plane:clipPlaneY},
                 z:{enabled:false,value:0,flipped:false,min:0,max:0,animating:false,animT:0,animDir:1,plane:clipPlaneZ}};
  var clipLineObjects=[],wallProjectionObjects=[];
  var globalBBox=null;
  var showIntersections = true;
  var clipMode = 'intersect'; // 'intersect' | 'clip'
  var modelMetadata = {}; // Store DLMF info for each model

  // ─── Initialize Scene ───
  function init() {
    scene=new THREE.Scene();scene.background=new THREE.Color(0x0b0c10);
    camera=new THREE.PerspectiveCamera(50,window.innerWidth/window.innerHeight,0.1,2000);
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:true});renderer.setSize(window.innerWidth,window.innerHeight);
    renderer.setPixelRatio(window.devicePixelRatio);renderer.localClippingEnabled=true;
    document.getElementById('canvas-container').appendChild(renderer.domElement);
    oc=new OrbitControls(camera,renderer.domElement);oc.enableDamping=true;oc.dampingFactor=0.05;
    oc.minDistance=1;oc.maxDistance=500;oc.autoRotate=false;oc.autoRotateSpeed=1.2;
    var ambL=new THREE.AmbientLight(0xffffff,0.6);scene.add(ambL);
    var dirL=new THREE.DirectionalLight(0xffffff,0.7);dirL.position.set(5,10,7);scene.add(dirL);
    gltfLoader=new GLTFLoader();
    camera.position.set(8,8,8);camera.lookAt(0,0,0);
  }
  init();

  // ─── DLMF Metadata Extraction ───
  function extractDLMFReference(filename) {
    // Pattern: XX-YY-FZ where XX is chapter, YY is section, Z is figure number
    // Example: 04-03-F3.glb -> Chapter 4, Section 3, Figure 3
    var match = filename.match(/(\d+)-(\d+)-F(\d+)/i);
    if (match) {
      return {
        chapter: parseInt(match[1]),
        section: parseInt(match[2]),
        figure: parseInt(match[3]),
        url: 'https://dlmf.nist.gov/' + parseInt(match[1]) + '.' + parseInt(match[2]) + '.F' + match[3] + '.mag'
      };
    }
    return null;
  }

  function createModelMetadata(filename) {
    var ref = extractDLMFReference(filename);
    if (!ref) return null;

    return {
      filename: filename,
      dlmfRef: ref,
      title: 'DLMF Figure ' + ref.chapter + '.' + ref.section + '.' + ref.figure,
      chapter: ref.chapter,
      section: ref.section,
      figure: ref.figure,
      url: ref.url,
      description: 'Loading from DLMF...',
      loaded: false
    };
  }

  // ─── Info Modal Functions ───
  function showInfoModal() {
    var modal = document.getElementById('info-modal');
    var modalBody = document.getElementById('modal-body');

    if (loadedModels.length === 0) return;

    var html = '<div class="modal-header">Model Information</div>';
    html += '<ul class="model-list">';

    loadedModels.forEach(function(model, idx) {
      var meta = modelMetadata[model.name] || createModelMetadata(model.name);
      if (meta) {
        modelMetadata[model.name] = meta;
        html += '<li data-model="' + idx + '">';
        html += '<strong>' + meta.title + '</strong>';
        html += '<span>Click to view on DLMF website</span>';
        html += '</li>';
      } else {
        html += '<li>';
        html += '<strong>' + model.name + '</strong>';
        html += '<span>No DLMF reference found</span>';
        html += '</li>';
      }
    });

    html += '</ul>';

    modalBody.innerHTML = html;
    modal.classList.add('visible');

    // Add click handlers for model items
    document.querySelectorAll('.model-list li[data-model]').forEach(function(li) {
      li.addEventListener('click', function() {
        var idx = parseInt(this.getAttribute('data-model'));
        var model = loadedModels[idx];
        var meta = modelMetadata[model.name];
        if (meta && meta.url) {
          window.open(meta.url, '_blank');
        }
      });
    });
  }

  function closeInfoModal() {
    document.getElementById('info-modal').classList.remove('visible');
  }

  // ─── Add Models Modal Functions ───
  function showAddModelsModal() {
    document.getElementById('add-models-modal').classList.add('visible');
  }

  function closeAddModelsModal() {
    document.getElementById('add-models-modal').classList.remove('visible');
  }

  function addNewModels(fileList) {
    var files=[];
    for(var i=0;i<fileList.length;i++){
      if(/\.(glb|gltf)$/i.test(fileList[i].name)) files.push(fileList[i]);
    }
    if(!files.length) return;

    // Clear existing models first
    clearAll();

    files.sort(function(a,b){return a.name.localeCompare(b.name);});

    Promise.all(files.map(function(f){return loadSingleModel(f);}))
      .then(function(){
        layoutModels();
        updateUI();
        closeAddModelsModal();
      })
      .catch(function(){
        if(loadedModels.length>0){
          layoutModels();
          updateUI();
        }
        closeAddModelsModal();
      });
  }

  // ─── Triangle-Plane Intersection ───
  function planeEdgeIntersect(plane, a, b, target) {
    var da = plane.distanceToPoint(a), db = plane.distanceToPoint(b);
    if (da*db > 0 || (da===0 && db===0)) return false;
    target.lerpVectors(a, b, da/(da-db));
    return true;
  }

  function computePlaneIntersection(plane) {
    var segs = [];
    var pA = new THREE.Vector3(), pB = new THREE.Vector3(), pC = new THREE.Vector3();
    loadedModels.forEach(function(entry) {
      entry.meshInfos.forEach(function(info) {
        var mesh=info.mesh, pos=mesh.geometry.attributes.position;
        if (!pos) return;
        var idx=mesh.geometry.index, wm=mesh.matrixWorld;
        var tc = idx ? idx.count/3 : pos.count/3;
        for (var i=0; i<tc; i++) {
          var i0,i1,i2;
          if (idx) { i0=idx.getX(i*3); i1=idx.getX(i*3+1); i2=idx.getX(i*3+2); }
          else { i0=i*3; i1=i*3+1; i2=i*3+2; }
          pA.set(pos.getX(i0),pos.getY(i0),pos.getZ(i0)).applyMatrix4(wm);
          pB.set(pos.getX(i1),pos.getY(i1),pos.getZ(i1)).applyMatrix4(wm);
          pC.set(pos.getX(i2),pos.getY(i2),pos.getZ(i2)).applyMatrix4(wm);
          var hits=[], h1=new THREE.Vector3(), h2=new THREE.Vector3(), h3=new THREE.Vector3();
          if (planeEdgeIntersect(plane,pA,pB,h1)) hits.push(h1.clone());
          if (planeEdgeIntersect(plane,pB,pC,h2)) hits.push(h2.clone());
          if (planeEdgeIntersect(plane,pC,pA,h3)) hits.push(h3.clone());
          if (hits.length >= 2) {
            segs.push(hits[0].x,hits[0].y,hits[0].z, hits[1].x,hits[1].y,hits[1].z);
          }
        }
      });
    });
    return new Float32Array(segs);
  }

  // ─── Build thick ribbon mesh from line segments on a wall ───
  function buildWallRibbon(segments, axis, wallVal, thickness, color) {
    var segCount = segments.length / 6;
    var positions = new Float32Array(segCount * 6 * 3);
    var idx = 0;

    for (var i = 0; i < segments.length; i += 6) {
      var x0=segments[i], y0=segments[i+1], z0=segments[i+2];
      var x1=segments[i+3], y1=segments[i+4], z1=segments[i+5];

      // Project onto wall
      if (axis === 'x') { x0 = wallVal; x1 = wallVal; }
      else if (axis === 'y') { y0 = wallVal; y1 = wallVal; }
      else { z0 = wallVal; z1 = wallVal; }

      // Compute direction of segment in the wall plane
      var dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
      var len = Math.sqrt(dx*dx + dy*dy + dz*dz);
      if (len < 1e-10) continue;

      // Normal perpendicular to segment, lying in the wall plane
      var nx, ny, nz;
      if (axis === 'x') {
        nx = 0; ny = -dz / len * thickness; nz = dy / len * thickness;
      } else if (axis === 'y') {
        nx = dz / len * thickness; ny = 0; nz = -dx / len * thickness;
      } else {
        nx = -dy / len * thickness; ny = dx / len * thickness; nz = 0;
      }

      // Quad: (p0-n, p0+n, p1+n, p0-n, p1+n, p1-n)
      positions[idx++]=x0-nx; positions[idx++]=y0-ny; positions[idx++]=z0-nz;
      positions[idx++]=x0+nx; positions[idx++]=y0+ny; positions[idx++]=z0+nz;
      positions[idx++]=x1+nx; positions[idx++]=y1+ny; positions[idx++]=z1+nz;

      positions[idx++]=x0-nx; positions[idx++]=y0-ny; positions[idx++]=z0-nz;
      positions[idx++]=x1+nx; positions[idx++]=y1+ny; positions[idx++]=z1+nz;
      positions[idx++]=x1-nx; positions[idx++]=y1-ny; positions[idx++]=z1-nz;
    }

    if (idx === 0) return null; // No valid segments

    var trimmed = new Float32Array(positions.buffer, 0, idx);
    var geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(trimmed, 3));
    geom.computeVertexNormals();

    var mat = new THREE.MeshBasicMaterial({
      color: color,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
      depthWrite: false,
      clippingPlanes: null // Don't clip the projection ribbons
    });

    var mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = 1002;
    return mesh;
  }

  // ─── Build thick ribbon mesh along the intersection curve (camera-facing) ───
  function buildIntersectRibbon(segments, axis, thickness) {
    var segCount = segments.length / 6;
    var positions = new Float32Array(segCount * 6 * 3);
    var idx = 0;

    for (var i = 0; i < segments.length; i += 6) {
      var x0=segments[i],   y0=segments[i+1], z0=segments[i+2];
      var x1=segments[i+3], y1=segments[i+4], z1=segments[i+5];

      // Direction of the segment
      var dx=x1-x0, dy=y1-y0, dz=z1-z0;
      var len=Math.sqrt(dx*dx+dy*dy+dz*dz);
      if (len < 1e-10) continue;

      // Widen perpendicular to the segment, but stay in the plane of the axis
      // so the ribbon lies flat on the intersection plane.
      var nx, ny, nz;
      if (axis === 'x') {
        // plane normal is X; widen in YZ plane perpendicular to segment
        nx = 0; ny = -dz/len * thickness; nz = dy/len * thickness;
      } else if (axis === 'y') {
        nx =  dz/len * thickness; ny = 0; nz = -dx/len * thickness;
      } else {
        nx = -dy/len * thickness; ny =  dx/len * thickness; nz = 0;
      }

      positions[idx++]=x0-nx; positions[idx++]=y0-ny; positions[idx++]=z0-nz;
      positions[idx++]=x0+nx; positions[idx++]=y0+ny; positions[idx++]=z0+nz;
      positions[idx++]=x1+nx; positions[idx++]=y1+ny; positions[idx++]=z1+nz;

      positions[idx++]=x0-nx; positions[idx++]=y0-ny; positions[idx++]=z0-nz;
      positions[idx++]=x1+nx; positions[idx++]=y1+ny; positions[idx++]=z1+nz;
      positions[idx++]=x1-nx; positions[idx++]=y1-ny; positions[idx++]=z1-nz;
    }

    if (idx === 0) return null;

    var trimmed = new Float32Array(positions.buffer, 0, idx);
    var geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(trimmed, 3));

    var mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: false,
      depthTest: false,
      depthWrite: false,
      clippingPlanes: null
    });

    var mesh = new THREE.Mesh(geom, mat);
    mesh.renderOrder = 1003; // above wall ribbons
    return mesh;
  }


  // Mathematically, we scale the height to h lying in the interval [0,4]
  // and the components are computed as follows:
  // ⟨R,G,B⟩ = {
  //   ⟨0, h, 1⟩       if 0 ≤ h < 1
  //   ⟨0, 1, 2-h⟩     if 1 ≤ h < 2
  //   ⟨h-2, 1, 0⟩     if 2 ≤ h < 3
  //   ⟨1, 4-h, 0⟩     if 3 ≤ h ≤ 4
  // }
  function dlmfColor(h) {
    h = Math.max(0, Math.min(4, h));
    var r, g, b;

    if (h < 1) {
      r = 0;
      g = h;
      b = 1;
    } else if (h < 2) {
      r = 0;
      g = 1;
      b = 2 - h;
    } else if (h < 3) {
      r = h - 2;
      g = 1;
      b = 0;
    } else {
      r = 1;
      g = 4 - h;
      b = 0;
    }

    return [r, g, b];
  }

  // ─── Four-Color Phase Mapping ───
  // Phase angle θ = atan2(Im, Re) ∈ (-π, π], divided into four quadrants:
  //   Q1: 0       ≤ θ < π/2   → Blue   (0, 0, 1)
  //   Q2: π/2     ≤ θ < π     → Green  (0, 1, 0)  [also θ = ±π boundary → Green]
  //   Q3: -π      ≤ θ < -π/2  → Red    (1, 0, 0)
  //   Q4: -π/2    ≤ θ < 0     → Yellow (1, 1, 0)
  // Colors sorted alphabetically: Blue, Green, Red, Yellow ✓
  function fourPhaseColor(theta) {
    if (theta >= 0 && theta < Math.PI/2)       return [0, 0, 1];   // Blue   Q1
    if (theta >= Math.PI/2)                     return [0, 1, 0];   // Green  Q2
    if (theta < -Math.PI/2)                     return [1, 0, 0];   // Red    Q3
    return [1, 1, 0];                                                // Yellow Q4
  }

  // ─── Continuous Phase Mapping ───
  // θ ∈ (-π, π] normalised to q ∈ [0, 4), then hue (degrees) via piecewise linear:
  //   hue = 60 * q           if 0 ≤ q < 1   → red → yellow
  //   hue = 60 * (2q − 1)    if 1 ≤ q < 2   → yellow → cyan
  //   hue = 60 * (q + 1)     if 2 ≤ q < 3   → cyan → blue
  //   hue = 60 * 2*(q − 1)   if 3 ≤ q < 4   → blue → red
  // Key anchors: θ=0 → red, θ=π/2 → yellow, θ=π → cyan, θ=3π/2 → blue
  function continuousPhaseColor(theta) {
    var t = theta < 0 ? theta + 2 * Math.PI : theta; // normalise to [0, 2π)
    var q = (t / (2 * Math.PI)) * 4;                 // q ∈ [0, 4)
    var hueDeg;
    if      (q < 1) hueDeg = 60 * q;
    else if (q < 2) hueDeg = 60 * (2 * q - 1);
    else if (q < 3) hueDeg = 60 * (q + 1);
    else            hueDeg = 60 * 2 * (q - 1);
    // HSV(hue, 1, 1) → RGB
    var h6 = hueDeg / 60, i = Math.floor(h6), f = h6 - i;
    var r, g, b;
    switch (i % 6) {
      case 0: r=1;   g=f;   b=0;   break;
      case 1: r=1-f; g=1;   b=0;   break;
      case 2: r=0;   g=1;   b=f;   break;
      case 3: r=0;   g=1-f; b=1;   break;
      case 4: r=f;   g=0;   b=1;   break;
      default:r=1;   g=0;   b=1-f; break;
    }
    return [r, g, b];
  }

  var cameraAnimating = false;
  var cameraAnimStart = null;
  var cameraAnimDuration = 1000; // ms
  var cameraStartPos = new THREE.Vector3();
  var cameraEndPos = new THREE.Vector3();
  var cameraStartTarget = new THREE.Vector3();
  var cameraEndTarget = new THREE.Vector3();

  // ─── Tour State ───
  var tourRunning = false;
  var tourStops = [];   // Array of {position: Vector3, target: Vector3}
  var tourIndex = 0;
  var tourPauseTimer = null;

  function easeInOutCubic(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function animateCamera(timestamp) {
    if (!cameraAnimating) return;

    if (cameraAnimStart === null) {
      cameraAnimStart = timestamp;
    }

    var elapsed = timestamp - cameraAnimStart;
    var progress = Math.min(elapsed / cameraAnimDuration, 1);
    var eased = easeInOutCubic(progress);

    camera.position.lerpVectors(cameraStartPos, cameraEndPos, eased);
    oc.target.lerpVectors(cameraStartTarget, cameraEndTarget, eased);
    oc.update();

    if (progress < 1) {
      requestAnimationFrame(animateCamera);
    } else {
      cameraAnimating = false;
      cameraAnimStart = null;
      // If tour is running, advance to next stop after a pause
      if (tourRunning) {
        tourPauseTimer = setTimeout(tourNextStop, 1000);
      }
    }
  }

  // ─── Tour Functions ───
  function startTour() {
    if (loadedModels.length < 2) return;
    tourStops = [];
    // Build a close-up stop for each model
    loadedModels.forEach(function(entry) {
      // Model center in world space
      var target = new THREE.Vector3();
      target.copy(entry.boundingCenter).add(entry.group.position);
      // Camera distance based on model's max dimension
      var maxDim = Math.max(entry.boundingSize.x, entry.boundingSize.y, entry.boundingSize.z);
      var dist = maxDim * 1.8;
      // Position camera along isometric diagonal from model center
      var offset = new THREE.Vector3(0.7, 0.5, 0.7).normalize().multiplyScalar(dist);
      var position = new THREE.Vector3().copy(target).add(offset);
      tourStops.push({position: position, target: target});
    });
    // Final stop: return to overview
    var overviewTarget = new THREE.Vector3();
    globalBBox.getCenter(overviewTarget);
    var bS = new THREE.Vector3();
    globalBBox.getSize(bS);
    var maxDim = Math.max(bS.x, bS.y, bS.z);
    var fov = camera.fov * (Math.PI / 180);
    var dist = (maxDim / 2) / Math.tan(fov / 2);
    var overviewPos = new THREE.Vector3(1,1,1).normalize().multiplyScalar(dist * 1.3).add(overviewTarget);
    tourStops.push({position: overviewPos, target: overviewTarget});

    tourIndex = 0;
    tourRunning = true;
    document.getElementById('btnTour').classList.add('active');
    document.getElementById('btnTour').textContent = 'Stop Tour';
    // Animate to first stop
    tourAnimateToStop(tourStops[0]);
  }

  function tourAnimateToStop(stop) {
    cameraStartPos.copy(camera.position);
    cameraStartTarget.copy(oc.target);
    cameraEndPos.copy(stop.position);
    cameraEndTarget.copy(stop.target);
    cameraAnimDuration = 800;
    cameraAnimating = true;
    cameraAnimStart = null;
    requestAnimationFrame(animateCamera);
  }

  function tourNextStop() {
    if (!tourRunning) return;
    tourIndex++;
    if (tourIndex >= tourStops.length) {
      // Tour complete
      stopTour();
      return;
    }
    tourAnimateToStop(tourStops[tourIndex]);
  }

  function stopTour() {
    tourRunning = false;
    if (tourPauseTimer) { clearTimeout(tourPauseTimer); tourPauseTimer = null; }
    cameraAnimDuration = 1000; // restore default
    document.getElementById('btnTour').classList.remove('active');
    document.getElementById('btnTour').textContent = 'Tour';
  }

  function setCameraView(view) {
    if (!globalBBox) return;

    var center = new THREE.Vector3();
    globalBBox.getCenter(center);
    var size = new THREE.Vector3();
    globalBBox.getSize(size);
    var maxDim = Math.max(size.x, size.y, size.z);
    var distance = maxDim * 2.5;

    var positions = {
      'top': [0, distance, 0],
      'bottom': [0, -distance, 0],
      'front': [0, 0, distance],
      'back': [0, 0, -distance],
      'left': [-distance, 0, 0],
      'right': [distance, 0, 0],
      'iso-front-right': [distance * 0.7, distance * 0.7, distance * 0.7],
      'iso-front-left': [-distance * 0.7, distance * 0.7, distance * 0.7],
      'iso-back-right': [distance * 0.7, distance * 0.7, -distance * 0.7],
      'iso-back-left': [-distance * 0.7, distance * 0.7, -distance * 0.7]
    };

    var pos = positions[view];
    if (pos) {
      // Store current position and target
      cameraStartPos.copy(camera.position);
      cameraStartTarget.copy(oc.target);

      // Set end position and target
      cameraEndPos.set(center.x + pos[0], center.y + pos[1], center.z + pos[2]);
      cameraEndTarget.copy(center);

      // Start animation
      cameraAnimating = true;
      cameraAnimStart = null;
      requestAnimationFrame(animateCamera);
    }
  }

  // ─── Layout Models ───
  function createBoundingBoxDisplay() {
    // Remove old displays
    if (bboxHelper) { scene.remove(bboxHelper); bboxHelper = null; }
    if (bboxLineHelper) { scene.remove(bboxLineHelper); bboxLineHelper = null; }
    if (axesGroup) { scene.remove(axesGroup); axesGroup = null; }

    if (!globalBBox) return;

    // Create wireframe box
    var boxGeom = new THREE.BoxGeometry(
      globalBBox.max.x - globalBBox.min.x,
      globalBBox.max.y - globalBBox.min.y,
      globalBBox.max.z - globalBBox.min.z
    );
    var edges = new THREE.EdgesGeometry(boxGeom);
    var lineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      opacity: 0.8,
      transparent: true,
      depthTest: false,
      clippingPlanes: null // Don't clip the bounding box
    });
    bboxLineHelper = new THREE.LineSegments(edges, lineMat);
    bboxLineHelper.renderOrder = 1000;
    var center = new THREE.Vector3();
    globalBBox.getCenter(center);
    bboxLineHelper.position.copy(center);
    scene.add(bboxLineHelper);

    // Create XYZ axes
    axesGroup = new THREE.Group();
    var axisLength = Math.max(
      globalBBox.max.x - globalBBox.min.x,
      globalBBox.max.y - globalBBox.min.y,
      globalBBox.max.z - globalBBox.min.z
    ) * 0.6;

    // X-axis (red)
    var xGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(globalBBox.min.x, globalBBox.min.y, globalBBox.min.z),
      new THREE.Vector3(globalBBox.min.x + axisLength, globalBBox.min.y, globalBBox.min.z)
    ]);
    var xLine = new THREE.Line(xGeom, new THREE.LineBasicMaterial({ color: 0xff3333, linewidth: 2, clippingPlanes: null }));
    axesGroup.add(xLine);

    // Y-axis (green)
    var yGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(globalBBox.min.x, globalBBox.min.y, globalBBox.min.z),
      new THREE.Vector3(globalBBox.min.x, globalBBox.min.y + axisLength, globalBBox.min.z)
    ]);
    var yLine = new THREE.Line(yGeom, new THREE.LineBasicMaterial({ color: 0x33ff33, linewidth: 2, clippingPlanes: null }));
    axesGroup.add(yLine);

    // Z-axis (blue)
    var zGeom = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(globalBBox.min.x, globalBBox.min.y, globalBBox.min.z),
      new THREE.Vector3(globalBBox.min.x, globalBBox.min.y, globalBBox.min.z + axisLength)
    ]);
    var zLine = new THREE.Line(zGeom, new THREE.LineBasicMaterial({ color: 0x3333ff, linewidth: 2, clippingPlanes: null }));
    axesGroup.add(zLine);

    // Add text labels using sprites
    function createTextLabel(text, color) {
      var canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 64;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = color;
      ctx.font = 'bold 48px Arial';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 64, 32);

      var texture = new THREE.CanvasTexture(canvas);
      var spriteMat = new THREE.SpriteMaterial({ map: texture, depthTest: false, clippingPlanes: null });
      var sprite = new THREE.Sprite(spriteMat);
      sprite.scale.set(axisLength * 0.15, axisLength * 0.075, 1);
      return sprite;
    }

    var xLabel = createTextLabel('X', '#ff3333');
    xLabel.position.set(globalBBox.min.x + axisLength * 1.1, globalBBox.min.y, globalBBox.min.z);
    axesGroup.add(xLabel);

    var yLabel = createTextLabel('Y', '#33ff33');
    yLabel.position.set(globalBBox.min.x, globalBBox.min.y + axisLength * 1.1, globalBBox.min.z);
    axesGroup.add(yLabel);

    var zLabel = createTextLabel('Z', '#3333ff');
    zLabel.position.set(globalBBox.min.x, globalBBox.min.y, globalBBox.min.z + axisLength * 1.1);
    axesGroup.add(zLabel);

    scene.add(axesGroup);
  }

  function layoutModels() {
    if(!loadedModels.length)return;
    var n=loadedModels.length;
    globalBBox=new THREE.Box3();
    if(n===1){
      loadedModels[0].group.position.set(0,0,0);
      globalBBox.setFromObject(loadedModels[0].group);
    } else {
      // Use maximum model dimension across all axes for uniform cubic cells
      // so the arrangement truly approximates a cube shape
      var maxDim=0;
      loadedModels.forEach(function(e){
        var d=Math.max(e.boundingSize.x, e.boundingSize.y, e.boundingSize.z);
        if(d>maxDim) maxDim=d;
      });
      var gapFactor=0.8;
      var cellSize=maxDim*(1+gapFactor);
      var cellW=cellSize, cellH=cellSize, cellD=cellSize;

      // Cube-root to approximate a cube arrangement
      var side=Math.ceil(Math.cbrt(n));
      var cols=side;
      var rows=side;
      var layers=Math.ceil(n/(cols*rows));
      // Tighten: reduce rows/layers if we have fewer models
      while(cols*rows*(layers-1)>=n && layers>1) layers--;
      while(cols*(rows-1)*layers>=n && rows>1) rows--;

      var idx=0;
      loadedModels.forEach(function(e){
        var layer=Math.floor(idx/(cols*rows));
        var rem=idx%(cols*rows);
        var row=Math.floor(rem/cols);
        var col=rem%cols;
        var xOffset=(col-(cols-1)/2)*cellW;
        var yOffset=(layer-(layers-1)/2)*cellH;
        var zOffset=(row-(rows-1)/2)*cellD;
        // Center model within its cell by subtracting its bounding center
        e.group.position.set(
          xOffset - e.boundingCenter.x,
          yOffset - e.boundingCenter.y,
          zOffset - e.boundingCenter.z
        );
        globalBBox.expandByObject(e.group);
        idx++;
      });
    }
    var minV={x:globalBBox.min.x,y:globalBBox.min.y,z:globalBBox.min.z};
    var maxV={x:globalBBox.max.x,y:globalBBox.max.y,z:globalBBox.max.z};
    ['x','y','z'].forEach(function(a){clipState[a].min=minV[a];clipState[a].max=maxV[a];clipState[a].value=minV[a];});
    createBoundingBoxDisplay();
    fitCameraToAll();
  }
  function fitCameraToAll() {
    if(!globalBBox)return;
    var bC=new THREE.Vector3();globalBBox.getCenter(bC);
    var bS=new THREE.Vector3();globalBBox.getSize(bS);
    var maxDim=Math.max(bS.x,bS.y,bS.z);
    var fov=camera.fov*(Math.PI/180),dist=(maxDim/2)/Math.tan(fov/2);
    var offset=new THREE.Vector3(1,1,1).normalize().multiplyScalar(dist*1.3);
    camera.position.copy(bC).add(offset);camera.lookAt(bC);oc.target.copy(bC);oc.update();
  }

  // ─── Clipping ───
  function getClipPlane(axis) {
    return clipState[axis].plane;
  }
  function getActiveClipPlanes() {
    var arr=[];
    ['x','y','z'].forEach(function(a){
      if(clipState[a].enabled) arr.push(clipState[a].plane);
    });
    return arr;
  }
  function setClipPlane(axis) {
    var s=clipState[axis],A=axis.toUpperCase();
    var slider=document.getElementById('clip'+A+'-slider');
    var t=parseInt(slider.value)/1000;
    // Reverse the slider: 0 = max clipping, 1000 = no clipping
    t = 1.0 - t;

    // Add padding so slider at 1000 (t=0) means completely outside bounds
    var range = s.max - s.min;
    var padding = range * 0.05; // 5% padding
    var extendedMin = s.min - padding;
    var extendedMax = s.max + padding;

    s.value = extendedMin + (extendedMax - extendedMin) * t;
    document.getElementById('clip'+A+'-value').textContent=s.value.toFixed(2);

    // When flipped=false: normal points in negative direction, clips from positive side
    // When flipped=true: normal points in positive direction, clips from negative side
    var sign=s.flipped?1:-1;
    if(axis==='x'){s.plane.normal.set(-sign,0,0);s.plane.constant=sign*s.value;}
    else if(axis==='y'){s.plane.normal.set(0,-sign,0);s.plane.constant=sign*s.value;}
    else{s.plane.normal.set(0,0,-sign);s.plane.constant=sign*s.value;}
  }
  function updateClipOnMaterials() {
    var planes = clipMode === 'clip' ? getActiveClipPlanes() : [];
    var cA = planes.length > 0 ? planes : null;
    loadedModels.forEach(function(e){e.meshInfos.forEach(function(info){
      var mats=Array.isArray(info.mesh.material)?info.mesh.material:[info.mesh.material];
      mats.forEach(function(m){m.clippingPlanes=cA;m.needsUpdate=true;});
    });});
  }
  function toggleClipAxis(axis) {
    var s=clipState[axis],A=axis.toUpperCase();
    s.enabled=!s.enabled;
    var tog=document.getElementById('clip'+A+'-toggle'),slider=document.getElementById('clip'+A+'-slider');
    slider.disabled=!s.enabled;
    if(s.enabled){
      tog.classList.add('active');
      tog.textContent='✓';
      // Start at max value (1000) - setClipPlane will position beyond bounds
      slider.value=1000;
      setClipPlane(axis);
    }
    else{
      tog.classList.remove('active');
      tog.textContent='';
      document.getElementById('clip'+A+'-value').textContent='—';
    }
    updateClipOnMaterials();
    updateClipVisuals();
  }
  function flipClipAxis(axis) {
    var s=clipState[axis];
    if(!s.enabled)return;
    s.flipped=!s.flipped;
    setClipPlane(axis);
    updateClipOnMaterials();
    updateClipVisuals();
  }
  function toggleClipAnim(axis) {
    var s=clipState[axis],A=axis.toUpperCase();if(!s.enabled)return;
    s.animating=!s.animating;
    var btn=document.getElementById('clip'+A+'-anim');
    if(s.animating){btn.classList.add('active');btn.textContent='⏸';}else{btn.classList.remove('active');btn.textContent='▶';}
  }
  ['x','y','z'].forEach(function(axis){
    var A=axis.toUpperCase();
    document.getElementById('clip'+A+'-toggle').addEventListener('click',function(){toggleClipAxis(axis);});
    document.getElementById('clip'+A+'-flip').addEventListener('click',function(){flipClipAxis(axis);});
    document.getElementById('clip'+A+'-anim').addEventListener('click',function(){toggleClipAnim(axis);});
    document.getElementById('clip'+A+'-slider').addEventListener('input',function(){setClipPlane(axis);updateClipOnMaterials();updateClipVisuals();});
  });

  // ─── Clip Visuals ───
  function updateClipVisuals() {
    clipLineObjects.forEach(function(o) { scene.remove(o); });
    clipLineObjects = [];
    wallProjectionObjects.forEach(function(o) { scene.remove(o); });
    wallProjectionObjects = [];

    if (!showIntersections || !globalBBox) return;

    // Compute ribbon thickness as fraction of bounding box
    var bSize = new THREE.Vector3();
    bSize.subVectors(globalBBox.max, globalBBox.min);
    var ribbonThickness = Math.max(bSize.x, bSize.y, bSize.z) * 0.003; // Increased from 0.005 for better visibility

    var axClr = { x: 0xff4444, y: 0x44ff44, z: 0x4488ff };

    ['x','y','z'].forEach(function(axis) {
      if (!clipState[axis].enabled) return;
      var segs = computePlaneIntersection(clipState[axis].plane);
      if (segs.length === 0) return;

      // White intersection ribbon — LineSegments linewidth is ignored by WebGL,
      // so we build a thick ribbon mesh instead for a visible, crisp curve.
      var intersectThickness = Math.max(bSize.x, bSize.y, bSize.z) * 0.004;
      var intersectRibbon = buildIntersectRibbon(segs, axis, intersectThickness);
      if (intersectRibbon) {
        scene.add(intersectRibbon);
        clipLineObjects.push(intersectRibbon);
      }

      // Thick ribbon projections on both walls
      var bMin = globalBBox.min, bMax = globalBBox.max;
      var wallVals;
      if (axis === 'x') wallVals = [bMin.x, bMax.x];
      else if (axis === 'y') wallVals = [bMin.y, bMax.y];
      else wallVals = [bMin.z, bMax.z];

      wallVals.forEach(function(wv) {
        var ribbon = buildWallRibbon(segs, axis, wv, ribbonThickness, axClr[axis]);
        if (ribbon) {
          scene.add(ribbon);
          wallProjectionObjects.push(ribbon);
        }
      });
    });
  }

  // ─── Load Model ───
  function loadSingleModel(file) {
    return new Promise(function(resolve, reject) {
      var url=URL.createObjectURL(file),fn=file.name;
      gltfLoader.load(url,function(gltf){
        var model=gltf.scene,group=new THREE.Group();
        group.add(model);scene.add(group);model.updateMatrixWorld(true);
        var meshes=[];model.traverse(function(c){if(c.isMesh)meshes.push(c);});
        var box=new THREE.Box3().setFromObject(model);
        var bC=new THREE.Vector3();box.getCenter(bC);
        var bS=new THREE.Vector3();box.getSize(bS);
        var gMinY=Infinity,gMaxY=-Infinity;
        meshes.forEach(function(mesh){var pos=mesh.geometry.attributes.position;if(!pos)return;var v=new THREE.Vector3();for(var i=0;i<pos.count;i++){v.set(pos.getX(i),pos.getY(i),pos.getZ(i)).applyMatrix4(mesh.matrixWorld);if(isFinite(v.y)){if(v.y<gMinY)gMinY=v.y;if(v.y>gMaxY)gMaxY=v.y;}}});
        var hasR=isFinite(gMinY)&&gMaxY>gMinY;
        var mI=[],tV=0;
        meshes.forEach(function(mesh){var pos=mesh.geometry.attributes.position;if(!pos)return;tV+=pos.count;
          var cnt=pos.count,dc=new Float32Array(cnt*3),pc=new Float32Array(cnt*3),cc=new Float32Array(cnt*3),v=new THREE.Vector3();
          var rng=hasR?(gMaxY-gMinY):1,mn=hasR?gMinY:0;
          for(var i=0;i<cnt;i++){
            v.set(pos.getX(i),pos.getY(i),pos.getZ(i)).applyMatrix4(mesh.matrixWorld);
            var h=((v.y-mn)/rng)*4,c=dlmfColor(h);dc[i*3]=c[0];dc[i*3+1]=c[1];dc[i*3+2]=c[2];
            var theta=Math.atan2(v.z,v.x);
            var p=fourPhaseColor(theta);pc[i*3]=p[0];pc[i*3+1]=p[1];pc[i*3+2]=p[2];
            var cp=continuousPhaseColor(theta);cc[i*3]=cp[0];cc[i*3+1]=cp[1];cc[i*3+2]=cp[2];
          }
          mI.push({mesh:mesh,origMaterial:mesh.material,origColorAttr:mesh.geometry.attributes.color?mesh.geometry.attributes.color.clone():null,dlmfColors:dc,phaseColors:pc,contPhaseColors:cc});});
        var entry={name:fn.replace(/\.(glb|gltf)$/i,''),group:group,meshInfos:mI,boundingSize:bS,boundingCenter:bC,meshCount:meshes.length,vertexCount:tV,_heightMin:hasR?gMinY:0,_heightRange:hasR?(gMaxY-gMinY):1};
        loadedModels.push(entry);applyColorModeToEntry(entry);resolve(entry);
      },undefined,function(err){reject(err);});
    });
  }
  function loadFiles(fileList) {
    var files=[];for(var i=0;i<fileList.length;i++){if(/\.(glb|gltf)$/i.test(fileList[i].name))files.push(fileList[i]);}
    if(!files.length)return;files.sort(function(a,b){return a.name.localeCompare(b.name);});
    Promise.all(files.map(function(f){return loadSingleModel(f);})).then(function(){layoutModels();updateUI();}).catch(function(){if(loadedModels.length>0){layoutModels();updateUI();}});
  }
  function updateUI() {
    document.getElementById('dropzone').classList.add('hidden');
    document.getElementById('controls').classList.add('visible');
    document.getElementById('clip-panel').classList.add('visible');
    document.getElementById('camera-panel').classList.add('visible');
    document.getElementById('legend').classList.toggle('visible',colorMode==='dlmf');
    document.getElementById('phase-legend').classList.toggle('visible',colorMode==='phase');
    document.getElementById('info-btn').classList.add('visible');
    var n=loadedModels.length;
    document.getElementById('model-name').textContent=n+' model'+(n===1?'':'s')+' loaded';
    document.getElementById('btnTour').style.display = n > 1 ? '' : 'none';

    document.getElementById('info').classList.add('visible');
    var html='';loadedModels.forEach(function(e){html+='<div class="model-entry"><strong>'+e.name+'</strong><br>Meshes: '+e.meshCount+' &middot; Verts: '+e.vertexCount.toLocaleString()+'</div>';});
    document.getElementById('info-content').innerHTML=html;
  }
  function applyColorModeToEntry(entry) {
    entry.meshInfos.forEach(function(info){var mesh=info.mesh,geom=mesh.geometry;
      var colors = colorMode==='phase' ? info.phaseColors
                 : colorMode==='contPhase' ? info.contPhaseColors
                 : info.dlmfColors;
      geom.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
      mesh.material=new THREE.MeshBasicMaterial({vertexColors:true,side:THREE.DoubleSide,wireframe:wireframeOn,clippingPlanes:null});
    });
  }
  function applyColorMode(){
    loadedModels.forEach(function(e){applyColorModeToEntry(e);});
    document.getElementById('legend').classList.toggle('visible', colorMode==='dlmf');
    document.getElementById('phase-legend').classList.toggle('visible', colorMode==='phase');
    document.getElementById('cont-phase-legend').classList.toggle('visible', colorMode==='contPhase');
    updateClipVisuals();
  }
  function clearAll() {
    if (tourRunning) stopTour();
    if (focusedModel) deselectModel();
    document.getElementById('btnTour').style.display = 'none';

    loadedModels.forEach(function(e){scene.remove(e.group);});loadedModels=[];
    if(bboxHelper){scene.remove(bboxHelper);bboxHelper=null;}
    if(bboxLineHelper){scene.remove(bboxLineHelper);bboxLineHelper=null;}
    if(axesGroup){scene.remove(axesGroup);axesGroup=null;}
    clipLineObjects.forEach(function(o){scene.remove(o);});clipLineObjects=[];
    wallProjectionObjects.forEach(function(o){scene.remove(o);});wallProjectionObjects=[];
    ['x','y','z'].forEach(function(a){var A=a.toUpperCase();clipState[a].enabled=false;clipState[a].flipped=false;clipState[a].animating=false;
      document.getElementById('clip'+A+'-toggle').classList.remove('active');document.getElementById('clip'+A+'-toggle').textContent='';
      document.getElementById('clip'+A+'-slider').disabled=true;document.getElementById('clip'+A+'-slider').value=0;
      document.getElementById('clip'+A+'-value').textContent='—';
      document.getElementById('clip'+A+'-anim').classList.remove('active');document.getElementById('clip'+A+'-anim').textContent='▶';
    });
    globalBBox=null;
    modelMetadata={};
    document.getElementById('dropzone').classList.remove('hidden');document.getElementById('controls').classList.remove('visible');
    document.getElementById('clip-panel').classList.remove('visible');document.getElementById('legend').classList.remove('visible');document.getElementById('phase-legend').classList.remove('visible');document.getElementById('cont-phase-legend').classList.remove('visible');
    document.getElementById('info').classList.remove('visible');document.getElementById('camera-panel').classList.remove('visible');
    document.getElementById('info-btn').classList.remove('visible');
    document.getElementById('model-name').textContent='';
  }

  // ─── Drag & Drop ───
  var dzEl=document.getElementById('dropzone'),doEl=document.getElementById('drop-overlay'),dCnt=0;
  document.addEventListener('dragenter',function(e){e.preventDefault();dCnt++;if(loadedModels.length>0)doEl.classList.add('visible');else dzEl.classList.add('dragover');});
  document.addEventListener('dragover',function(e){e.preventDefault();});
  document.addEventListener('dragleave',function(e){e.preventDefault();dCnt--;if(dCnt<=0){dCnt=0;dzEl.classList.remove('dragover');doEl.classList.remove('visible');}});
  document.addEventListener('drop',function(e){e.preventDefault();dCnt=0;dzEl.classList.remove('dragover');doEl.classList.remove('visible');if(e.dataTransfer.files.length>0)loadFiles(e.dataTransfer.files);});
  document.getElementById('file-input').addEventListener('change',function(e){if(e.target.files.length>0)loadFiles(e.target.files);});

  // ─── Inline handler replacements ───
  document.getElementById('browse-btn').addEventListener('click', function() {
    document.getElementById('file-input').click();
  });
  document.getElementById('dropzone-library-btn').addEventListener('click', function() {
    openLibraryModal();
  });

  // ─── Model Click-to-Rotate / Examine Mode ───
  var mouseDownPos = {x:0, y:0};
  var isDraggingModel = false;
  var lastDragPos = {x:0, y:0};
  var DRAG_SPEED = 0.008;          // radians per pixel of drag

  // Examine mode (always on): nothing moves without mouse input.
  // Dragging rotates the model(s) about their own centers in the direction of
  // the mouse. Releasing while the mouse is moving keeps the model spinning in
  // that direction at the mouse's speed; releasing while still stops it.
  // Rotation is quaternion-based, so there is no pole clamp.
  var examineOn = false;
  var spinAxis = new THREE.Vector3(0, 1, 0);
  var spinSpeed = 0;
  var SPIN_DAMPING = 0.6;   // per second; speed decays as exp(-SPIN_DAMPING*t)
  var SPIN_MIN = 0.01;      // rad/s; below this the spin stops
  var dragVel = { axis: new THREE.Vector3(0, 1, 0), speed: 0, t: 0 };

  var _q = new THREE.Quaternion(), _c = new THREE.Vector3(), _v = new THREE.Vector3();

  // Rotate an entry's group about its own bounding center (world space).
  // Works for any accumulated rotation (the old code assumed identity rotation,
  // which made the pivot drift after the first drag).
  function rotateEntryAboutCenter(entry, axis, angle) {
    var group = entry.group;
    group.updateMatrixWorld(true);
    _c.copy(entry.boundingCenter);
    group.localToWorld(_c);                 // current world-space center
    _q.setFromAxisAngle(axis, angle);
    _v.copy(group.position).sub(_c).applyQuaternion(_q);
    group.position.copy(_c).add(_v);
    group.quaternion.premultiply(_q);
  }

  function examineTargets() {
    return focusedModel ? [focusedModel] : loadedModels;
  }

  // Convert a screen drag (dx, dy pixels) into a world axis + angle relative
  // to the camera, trackball-style (no gimbal / pole limits).
  function dragToAxisAngle(dx, dy, outAxis) {
    var camUp = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
    var camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
    outAxis.copy(camUp).multiplyScalar(dx).addScaledVector(camRight, dy);
    var len = Math.sqrt(dx*dx + dy*dy);
    if (len < 1e-6) return 0;
    outAxis.divideScalar(len);
    return len * DRAG_SPEED;
  }

  function setExamine(on) {
    examineOn = on;
    oc.autoRotate = false;          // camera orbit no longer used for Rotate
    oc.enableRotate = !on;          // drag rotates objects, not the camera
    renderer.domElement.style.cursor = on || focusedModel ? 'grab' : '';
    spinSpeed = 0;
  }

  renderer.domElement.addEventListener('mousedown', function(e) {
    mouseDownPos.x = e.clientX;
    mouseDownPos.y = e.clientY;
    if ((focusedModel || examineOn) && e.button === 0) {
      isDraggingModel = true;
      lastDragPos.x = e.clientX;
      lastDragPos.y = e.clientY;
      dragVel.speed = 0; dragVel.t = performance.now();
      spinSpeed = 0;           // grabbing the model stops any spin
      oc.enableRotate = false; // object rotation, not camera orbit
      renderer.domElement.style.cursor = 'grabbing';
      e.preventDefault();
    }
  });

  renderer.domElement.addEventListener('mousemove', function(e) {
    if (!isDraggingModel) return;
    var dx = e.clientX - lastDragPos.x;
    var dy = e.clientY - lastDragPos.y;
    lastDragPos.x = e.clientX;
    lastDragPos.y = e.clientY;

    var axis = new THREE.Vector3();
    var angle = dragToAxisAngle(dx, dy, axis);
    if (angle === 0) return;
    examineTargets().forEach(function(entry) { rotateEntryAboutCenter(entry, axis, angle); });

    // Track mouse angular velocity (rad/s), smoothed over recent moves
    var now = performance.now();
    var dt = Math.max((now - dragVel.t) / 1000, 1e-3);
    var k = Math.min(dt / 0.05, 1);   // ~50 ms smoothing window
    dragVel.axis.multiplyScalar(dragVel.speed * (1 - k)).addScaledVector(axis, (angle / dt) * k);
    dragVel.speed = dragVel.axis.length();
    if (dragVel.speed > 1e-6) dragVel.axis.divideScalar(dragVel.speed); else dragVel.axis.copy(axis);
    dragVel.t = now;
  });

  window.addEventListener('mouseup', function(e) {
    if (isDraggingModel) {
      isDraggingModel = false;
      oc.enableRotate = !examineOn;
      renderer.domElement.style.cursor = (focusedModel || examineOn) ? 'grab' : '';
      // Keep spinning in the mouse's direction at the mouse's speed;
      // if the mouse had stopped before release, the model stays still.
      if (examineOn && performance.now() - dragVel.t < 80 && dragVel.speed > 0.05) {
        spinAxis.copy(dragVel.axis);
        spinSpeed = Math.min(dragVel.speed, 12);
      } else {
        spinSpeed = 0;
      }
    }
    // Check for click (not drag) to select/deselect
    var dx = e.clientX - mouseDownPos.x, dy = e.clientY - mouseDownPos.y;
    if (dx*dx + dy*dy > 25) return;
    if (loadedModels.length < 2) return;

    mouseVec.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouseVec.y = -(e.clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouseVec, camera);

    var hitEntry = null;
    var closestDist = Infinity;
    loadedModels.forEach(function(entry) {
      var meshes = [];
      entry.group.traverse(function(c) { if (c.isMesh) meshes.push(c); });
      var hits = raycaster.intersectObjects(meshes, false);
      if (hits.length > 0 && hits[0].distance < closestDist) {
        closestDist = hits[0].distance;
        hitEntry = entry;
      }
    });

    if (hitEntry) {
      selectModel(hitEntry);
    } else if (focusedModel) {
      deselectModel();
    }
  });

  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && focusedModel) deselectModel();
  });

  function selectModel(entry) {
    focusedModel = entry;
    renderer.domElement.style.cursor = 'grab';
    document.getElementById('model-name').textContent = entry.name + '  —  drag to rotate  (Esc to deselect)';
  }

  function deselectModel() {
    focusedModel = null;
    renderer.domElement.style.cursor = examineOn ? 'grab' : '';
    var n = loadedModels.length;
    document.getElementById('model-name').textContent = n + ' model' + (n===1?'':'s') + ' loaded';
  }

  // ─── Camera Viewpoint Buttons ───
  document.querySelectorAll('.viewpoint-btn').forEach(function(btn) {
    btn.addEventListener('click', function() {
      var view = this.getAttribute('data-view');
      setCameraView(view);
    });
  });

  // ─── Buttons ───
  document.getElementById('btnWireframe').addEventListener('click',function(){wireframeOn=!wireframeOn;this.textContent=wireframeOn?'On':'Off';this.classList.toggle('active',wireframeOn);applyColorMode();});
  setExamine(true); // examine mode is the default (no toggle button)
  function setACB(id){['btnDLMF','btnPhase','btnContPhase'].forEach(function(b){document.getElementById(b).classList.toggle('active',b===id);});}
  document.getElementById('btnDLMF').addEventListener('click',function(){colorMode='dlmf';setACB('btnDLMF');applyColorMode();});
  document.getElementById('btnPhase').addEventListener('click',function(){colorMode='phase';setACB('btnPhase');applyColorMode();});
  document.getElementById('btnContPhase').addEventListener('click',function(){colorMode='contPhase';setACB('btnContPhase');applyColorMode();});
  document.getElementById('clipModeIntersect').addEventListener('click',function(){
    clipMode='intersect';
    this.classList.add('active');document.getElementById('clipModeClip').classList.remove('active');
    updateClipOnMaterials();updateClipVisuals();
  });
  document.getElementById('clipModeClip').addEventListener('click',function(){
    clipMode='clip';
    this.classList.add('active');document.getElementById('clipModeIntersect').classList.remove('active');
    updateClipOnMaterials();updateClipVisuals();
  });
  document.getElementById('btnClear').addEventListener('click',clearAll);
  document.getElementById('bgSlider').addEventListener('input',function(){
    var v=parseInt(this.value);
    scene.background=new THREE.Color(v/255,v/255,v/255);
    var hex='#'+v.toString(16).padStart(2,'0').repeat(3);
    document.body.style.background=hex;
  });
  document.getElementById('btnReset').addEventListener('click',function(){
    if(!loadedModels.length)return;
    if(focusedModel) deselectModel();
    // Reset all model rotations
    loadedModels.forEach(function(e){ e.group.quaternion.identity(); });
    layoutModels();
    setExamine(true); // stop any spin
  });
  document.getElementById('btnTour').addEventListener('click',function(){
    if (tourRunning) { stopTour(); } else { startTour(); }
  });


  // ─── Info Button & Modal ───
  document.getElementById('info-btn').addEventListener('click', showInfoModal);
  document.getElementById('modal-close').addEventListener('click', closeInfoModal);
  document.getElementById('info-modal').addEventListener('click', closeInfoModal);

  // ─── Add Models Button & Modal ───
  document.getElementById('btnAddModels').addEventListener('click', showAddModelsModal);
  document.getElementById('add-modal-close').addEventListener('click', closeAddModelsModal);
  document.getElementById('add-models-modal').addEventListener('click', function(e) {
    if (e.target === this) closeAddModelsModal();
  });

  // Add Models - Browse button
  document.getElementById('add-browse-btn').addEventListener('click', function(e) {
    e.stopPropagation(); // Prevent event bubbling
    document.getElementById('add-file-input').click();
  });

  // Add Models - File input
  document.getElementById('add-file-input').addEventListener('change', function(e) {
    if (e.target.files.length > 0) {
      addNewModels(e.target.files);
      e.target.value = ''; // Reset input
    }
  });

  // Add Models - Drag and drop on the dropzone
  var addDropzone = document.getElementById('add-dropzone');
  var addDragCounter = 0;

  addDropzone.addEventListener('dragenter', function(e) {
    e.preventDefault();
    e.stopPropagation();
    addDragCounter++;
    this.classList.add('dragover');
  });

  addDropzone.addEventListener('dragover', function(e) {
    e.preventDefault();
    e.stopPropagation();
  });

  addDropzone.addEventListener('dragleave', function(e) {
    e.preventDefault();
    e.stopPropagation();
    addDragCounter--;
    if (addDragCounter <= 0) {
      addDragCounter = 0;
      this.classList.remove('dragover');
    }
  });

  addDropzone.addEventListener('drop', function(e) {
    e.preventDefault();
    e.stopPropagation();
    addDragCounter = 0;
    this.classList.remove('dragover');
    if (e.dataTransfer.files.length > 0) {
      addNewModels(e.dataTransfer.files);
    }
  });

  // ─── DLMF Library ───
  var DLMF_FILES = [
    "04-03-F3.glb","04-03-F4.glb","04-03-F4C.glb","04-15-F10.glb","04-15-F11.glb","04-15-F12.glb","04-15-F13.glb","04-15-F8.glb",
    "04-15-F9.glb","05-03-F4.glb","05-03-F5.glb","05-03-F6.glb","06-03-F3.glb","07-03-F5.glb","07-03-F6.glb","08-03-F10.glb",
    "08-03-F11.glb","08-03-F12.glb","08-03-F13.glb","08-03-F14.glb","08-03-F15.glb","08-03-F16.glb","08-03-F6.glb","08-03-F7.glb",
    "08-03-F8.glb","08-03-F9.glb","08-19-F1.glb","08-19-F2.glb","08-19-F3.glb","08-19-F4.glb","08-19-F5.glb","09-03-F3.glb",
    "09-03-F4.glb","09-03-F5.glb","09-03-F6.glb","10-03-F10.glb","10-03-F11.glb","10-03-F12.glb","10-03-F13.glb","10-03-F14.glb",
    "10-03-F15.glb","10-03-F16.glb","10-03-F5.glb","10-03-F6.glb","10-03-F7.glb","10-03-F8.glb","10-03-F9.glb","10-26-F3.glb",
    "10-26-F4.glb","10-26-F5.glb","10-26-F6.glb","11-03-F10.glb","11-03-F11.glb","11-03-F12.glb","11-03-F17.glb","11-03-F18.glb",
    "11-03-F19.glb","11-03-F20.glb","11-03-F5.glb","11-03-F6.glb","11-03-F7.glb","11-03-F8.glb","11-03-F9.glb","11-10-F3.glb",
    "11-10-F4.glb","12-03-F10.glb","12-03-F7.glb","12-03-F8.glb","12-03-F9.glb","14-04-F13.glb","14-04-F14.glb","14-04-F15.glb",
    "14-04-F16.glb","14-04-F29.glb","14-04-F30.glb","14-04-F31.glb","14-04-F32.glb","14-22-F1.glb","14-22-F2.glb","14-22-F3.glb",
    "14-22-F4.glb","15-03-F5.glb","15-03-F6.glb","15-03-F7.glb","18-04-F8.glb","18-04-F9.glb","19-03-F10.glb","19-03-F11.glb",
    "19-03-F12.glb","19-03-F3.glb","19-03-F5.glb","19-03-F6.glb","19-03-F7.glb","19-03-F8.glb","19-17-F8.glb","21-04-F1-a1.glb",
    "21-04-F1-a2.glb","21-04-F1-a3.glb","21-04-F1-b1.glb","21-04-F1-b2.glb","21-04-F1-b3.glb","21-04-F1-c1.glb","21-04-F1-c2.glb",
    "21-04-F1-c3.glb","21-04-F2.glb","21-04-F3.glb","21-04-F4.glb","21-04-F5.glb","22-03-F13.glb","22-03-F14.glb","22-03-F15.glb",
    "22-03-F16.glb","22-03-F17.glb","22-03-F18.glb","22-03-F19.glb","22-03-F20.glb","22-03-F21.glb","22-03-F24.glb",
    "22-03-F25.glb","23-04-F10.glb","23-04-F11.glb","23-04-F12.glb","23-04-F8.glb","23-04-F9.glb","23-16-F2.glb","23-16-F3.glb",
    "25-03-F3.glb","25-11-F2.glb","25-12-F2.glb","28-03-F10.glb","28-03-F11.glb","28-03-F12.glb","28-03-F13.glb","28-03-F9.glb",
    "28-13-F2.glb","28-13-F3.glb","28-13-F4.glb","28-13-F5.glb","28-21-F1.glb","28-21-F2.glb","28-21-F3.glb","28-21-F4.glb",
    "28-21-F5.glb","28-21-F6.glb","29-04-F10.glb","29-04-F11.glb","29-04-F12.glb","29-04-F25.glb","29-04-F26.glb","29-04-F27.glb",
    "29-04-F28.glb","29-04-F29.glb","29-04-F30.glb","29-04-F31.glb","29-04-F32.glb","29-04-F9.glb","29-13-F21.glb",
    "29-13-F22.glb","29-13-F23.glb","30-07-F10.glb","30-07-F15.glb","30-07-F16.glb","30-07-F17.glb","30-07-F18.glb",
    "30-07-F19.glb","30-07-F20.glb","30-07-F21.glb","30-07-F9.glb","33-03-F7.glb","33-03-F8.glb","33-15-F10.glb","33-15-F11.glb",
    "33-15-F6.glb","33-15-F7.glb","33-15-F8.glb","33-15-F9.glb","36-03-F10b.glb","36-03-F11b.glb","36-03-F12b.glb",
    "36-03-F1b.glb","36-03-F2b.glb","36-03-F3b.glb","36-03-F4b.glb","36-03-F5b.glb","36-03-F6b.glb","36-03-F7b.glb",
    "36-03-F8b.glb","36-03-F9b.glb"
  ];
  var librarySelected = new Set();

  function loadModelFromPath(filePath, fileName) {
    return new Promise(function(resolve, reject) {
      var fn = fileName || filePath.split('/').pop();
      gltfLoader.load(filePath, function(gltf) {
        var model=gltf.scene,group=new THREE.Group();
        group.add(model);scene.add(group);model.updateMatrixWorld(true);
        var meshes=[];model.traverse(function(c){if(c.isMesh)meshes.push(c);});
        var box=new THREE.Box3().setFromObject(model);
        var bC=new THREE.Vector3();box.getCenter(bC);
        var bS=new THREE.Vector3();box.getSize(bS);
        var gMinY=Infinity,gMaxY=-Infinity;
        meshes.forEach(function(mesh){var pos=mesh.geometry.attributes.position;if(!pos)return;var v=new THREE.Vector3();for(var i=0;i<pos.count;i++){v.set(pos.getX(i),pos.getY(i),pos.getZ(i)).applyMatrix4(mesh.matrixWorld);if(isFinite(v.y)){if(v.y<gMinY)gMinY=v.y;if(v.y>gMaxY)gMaxY=v.y;}}});
        var hasR=isFinite(gMinY)&&gMaxY>gMinY;
        var mI=[],tV=0;
        meshes.forEach(function(mesh){var pos=mesh.geometry.attributes.position;if(!pos)return;tV+=pos.count;
          var cnt=pos.count,dc=new Float32Array(cnt*3),pc=new Float32Array(cnt*3),cc=new Float32Array(cnt*3),v=new THREE.Vector3();
          var rng=hasR?(gMaxY-gMinY):1,mn=hasR?gMinY:0;
          for(var i=0;i<cnt;i++){
            v.set(pos.getX(i),pos.getY(i),pos.getZ(i)).applyMatrix4(mesh.matrixWorld);
            var h=((v.y-mn)/rng)*4,c=dlmfColor(h);dc[i*3]=c[0];dc[i*3+1]=c[1];dc[i*3+2]=c[2];
            var theta=Math.atan2(v.z,v.x);
            var p=fourPhaseColor(theta);pc[i*3]=p[0];pc[i*3+1]=p[1];pc[i*3+2]=p[2];
            var cp=continuousPhaseColor(theta);cc[i*3]=cp[0];cc[i*3+1]=cp[1];cc[i*3+2]=cp[2];
          }
          mI.push({mesh:mesh,origMaterial:mesh.material,origColorAttr:mesh.geometry.attributes.color?mesh.geometry.attributes.color.clone():null,dlmfColors:dc,phaseColors:pc,contPhaseColors:cc});});
        var entry={name:fn.replace(/\.(glb|gltf)$/i,''),group:group,meshInfos:mI,boundingSize:bS,boundingCenter:bC,meshCount:meshes.length,vertexCount:tV,_heightMin:hasR?gMinY:0,_heightRange:hasR?(gMaxY-gMinY):1};
        loadedModels.push(entry);applyColorModeToEntry(entry);resolve(entry);
      },undefined,function(err){reject(err);});
    });
  }

  function groupFilesByChapter(files) {
    var groups = {};
    files.forEach(function(f) {
      var ch = f.match(/^(\d+)/);
      var key = ch ? 'Chapter ' + ch[1] : 'Other';
      if (!groups[key]) groups[key] = [];
      groups[key].push(f);
    });
    return groups;
  }

  function renderLibraryList(filter) {
    var listEl = document.getElementById('library-list');
    var filtered = DLMF_FILES;
    if (filter) {
      var q = filter.toLowerCase();
      filtered = DLMF_FILES.filter(function(f){ return f.toLowerCase().indexOf(q) !== -1; });
    }
    var groups = groupFilesByChapter(filtered);
    var keys = Object.keys(groups).sort(function(a,b){
      var na = parseInt(a.replace(/\D/g,'')) || 0, nb = parseInt(b.replace(/\D/g,'')) || 0;
      return na - nb;
    });
    var html = '';
    keys.forEach(function(key) {
      html += '<div class="library-chapter"><div class="library-chapter-title" data-chapter-files="' + groups[key].join(',') + '">' + key + ' (' + groups[key].length + ')</div><div>';
      groups[key].forEach(function(f) {
        var label = f.replace('.glb','');
        var sel = librarySelected.has(f) ? ' selected' : '';
        html += '<span class="library-item' + sel + '" data-file="' + f + '">' + label + '</span>';
      });
      html += '</div></div>';
    });
    if (!filtered.length) html = '<p style="color:var(--text-dim);font-size:12px;padding:20px;text-align:center;">No matching files</p>';
    listEl.innerHTML = html;
    updateLibraryCount();
  }

  function updateLibraryCount() {
    document.getElementById('library-selected-count').textContent = librarySelected.size + ' selected';
    document.getElementById('library-load-btn').textContent = librarySelected.size > 0 ? 'Load ' + librarySelected.size + ' Model' + (librarySelected.size === 1 ? '' : 's') : 'Load Selected';
  }

  function openLibraryModal() {
    librarySelected.clear();
    renderLibraryList('');
    document.getElementById('library-search').value = '';
    document.getElementById('dlmf-library-modal').classList.add('visible');
    document.getElementById('library-search').focus();
  }

  function closeLibraryModal() {
    document.getElementById('dlmf-library-modal').classList.remove('visible');
  }

  function loadLibrarySelection() {
    if (librarySelected.size === 0) return;
    var files = Array.from(librarySelected).sort();
    clearAll();
    closeLibraryModal();
    Promise.all(files.map(function(f){ return loadModelFromPath('DLMFglb/' + f, f); }))
      .then(function(){ layoutModels(); updateUI(); })
      .catch(function(){ if(loadedModels.length > 0){ layoutModels(); updateUI(); } });
  }

  // Library event listeners
  document.getElementById('library-modal-close').addEventListener('click', closeLibraryModal);
  document.getElementById('dlmf-library-modal').addEventListener('click', function(e) {
    if (e.target === this) closeLibraryModal();
  });
  document.getElementById('library-search').addEventListener('input', function() {
    renderLibraryList(this.value);
  });
  document.getElementById('library-list').addEventListener('click', function(e) {
    // Check if a chapter title was clicked
    var chapterTitle = e.target.closest('.library-chapter-title');
    if (chapterTitle) {
      var files = chapterTitle.getAttribute('data-chapter-files').split(',');
      // Toggle: if all are selected, deselect all; otherwise select all
      var allSelected = files.every(function(f){ return librarySelected.has(f); });
      var chapter = chapterTitle.closest('.library-chapter');
      var items = chapter.querySelectorAll('.library-item');
      if (allSelected) {
        files.forEach(function(f){ librarySelected.delete(f); });
        items.forEach(function(el){ el.classList.remove('selected'); });
      } else {
        files.forEach(function(f){ librarySelected.add(f); });
        items.forEach(function(el){ el.classList.add('selected'); });
      }
      updateLibraryCount();
      return;
    }
    var item = e.target.closest('.library-item');
    if (!item) return;
    var f = item.getAttribute('data-file');
    if (librarySelected.has(f)) { librarySelected.delete(f); item.classList.remove('selected'); }
    else { librarySelected.add(f); item.classList.add('selected'); }
    updateLibraryCount();
  });
  document.getElementById('library-load-btn').addEventListener('click', loadLibrarySelection);
  document.getElementById('library-select-all').addEventListener('click', function() {
    document.querySelectorAll('#library-list .library-item').forEach(function(el) {
      librarySelected.add(el.getAttribute('data-file'));
      el.classList.add('selected');
    });
    updateLibraryCount();
  });
  document.getElementById('library-select-none').addEventListener('click', function() {
    librarySelected.clear();
    document.querySelectorAll('#library-list .library-item').forEach(function(el) {
      el.classList.remove('selected');
    });
    updateLibraryCount();
  });
  document.getElementById('btnLibrary').addEventListener('click', openLibraryModal);

  // ─── Adaptive camera near/far ───
  // Fit near/far to a bounding sphere of every model (radius = half the
  // bbox diagonal, so it holds for any rotation) so spinning objects are
  // never sliced by the camera's clip planes.
  var _sph = new THREE.Sphere(), _ms = new THREE.Sphere();
  function updateCameraClipRange() {
    if (!loadedModels.length) return;
    _sph.makeEmpty();
    loadedModels.forEach(function(e) {
      e.group.updateMatrixWorld(true);
      _ms.center.copy(e.boundingCenter); e.group.localToWorld(_ms.center);
      _ms.radius = e.boundingSize.length() / 2;
      _sph.union(_ms);
    });
    if (globalBBox && !globalBBox.isEmpty()) { var gs = new THREE.Sphere(); globalBBox.getBoundingSphere(gs); _sph.union(gs); }
    var R = Math.max(_sph.radius, 1e-3);
    var d = camera.position.distanceTo(_sph.center);
    var near = Math.max((d - R) * 0.5, R * 1e-3, 1e-4);
    var far = d + R * 2;
    if (Math.abs(near - camera.near) > near * 0.05 || Math.abs(far - camera.far) > far * 0.05) {
      camera.near = near; camera.far = far; camera.updateProjectionMatrix();
    }
    oc.maxDistance = Math.max(500, R * 20);
  }

  // ─── Animate ───
  var lastTime = 0;
  function animate(time) {
    requestAnimationFrame(animate);
    var dt = lastTime ? (time-lastTime)/1000 : 0; lastTime = time;
    if (dt > 0.1) dt = 0.1;
    var needsUpdate = false;
    ['x','y','z'].forEach(function(axis) {
      var s = clipState[axis];
      if (!s.animating || !s.enabled) return;
      s.animT += s.animDir * ANIM_SPEED * dt;
      if (s.animT >= 1) { s.animT = 1; s.animDir = -1; }
      if (s.animT <= 0) { s.animT = 0; s.animDir = 1; }
      // Reverse the slider value for display (since slider is reversed)
      document.getElementById('clip'+axis.toUpperCase()+'-slider').value = Math.round((1.0 - s.animT) * 1000);
      setClipPlane(axis);
      needsUpdate = true;
    });
    if (needsUpdate) { updateClipOnMaterials(); updateClipVisuals(); }
    // Examine mode: continuous spin (paused while the user is dragging)
    if (examineOn && !isDraggingModel && dt > 0 && spinSpeed > 0) {
      examineTargets().forEach(function(entry) { rotateEntryAboutCenter(entry, spinAxis, spinSpeed * dt); });
      spinSpeed *= Math.exp(-SPIN_DAMPING * dt);   // damping: spin slows to a stop
      if (spinSpeed < SPIN_MIN) spinSpeed = 0;
    }
    updateCameraClipRange();
    oc.update(); renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);
  window.addEventListener('resize',function(){camera.aspect=window.innerWidth/window.innerHeight;camera.updateProjectionMatrix();renderer.setSize(window.innerWidth,window.innerHeight);});

})();
