/**
 * FYN 3D Biomechanics & Ecorche Muscle Simulation Engine (Three.js)
 * Renders studio-lit 3D anatomical figures on realistic white/chrome gym equipment,
 * striated monochrome musculature with glowing coral-salmon target muscles,
 * highlighted important form steps, camera presets, and Wrong (X) vs Right (✓) split-screen mode.
 */
(function (global) {
  'use strict';

  function createMuscleTexture(baseHex, stripeHex, isStriated = true) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext('2d');
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 128, 128);
    if (isStriated) {
      for (let y = 0; y < 128; y += 5) {
        ctx.fillStyle = stripeHex;
        ctx.globalAlpha = 0.24;
        ctx.fillRect(0, y, 128, 2);
      }
      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(2, 2, 124, 124);
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2, 2);
    return tex;
  }

  function createBrickWallTexture() {
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#0f131a';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#151a24';
    const rows = 8;
    const cols = 4;
    const bh = 256 / rows;
    const bw = 256 / cols;
    for (let r = 0; r < rows; r++) {
      const offset = (r % 2) * (bw / 2);
      for (let col = -1; col <= cols; col++) {
        ctx.fillRect(col * bw + offset + 2, r * bh + 2, bw - 4, bh - 4);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 2);
    return tex;
  }

  class FynBiomech3DPlayer {
    constructor(containerEl, opts = {}) {
      this.container = containerEl;
      this.motionType = String(opts.motionType || 'press').toLowerCase();
      this.exerciseName = opts.exerciseName || 'Incline Smith Bench Press';
      this.primaryMuscle = opts.primaryMuscle || 'Pectoralis Major';
      this.splitMode = opts.splitMode !== false; // Default side-by-side X vs ✓
      this.cameraPreset = opts.cameraPreset || 'diag'; // 'diag' | 'front' | 'side'
      this.paused = false;
      this.activeStep = 0; // 0..3
      this.phase = 0;
      this.orbitYaw = 0.45;
      this.orbitPitch = 0.32;
      this.rafId = null;
      this.disposed = false;

      this._init();
    }

    _init() {
      if (!this.container || typeof THREE === 'undefined') {
        this._renderPosterFallback();
        return;
      }

      try {
        const w = Math.max(320, this.container.clientWidth || 560);
        const h = Math.max(240, this.container.clientHeight || 320);

        this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        this.renderer.setSize(w, h);
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        this.renderer.setScissorTest(true);

        this.container.innerHTML = '';
        this.renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab;';
        this.container.appendChild(this.renderer.domElement);

        this._initMaterials();
        this.sceneWrong = this._buildScene('wrong');
        this.sceneRight = this._buildScene('right');

        this.camera = new THREE.PerspectiveCamera(40, (this.splitMode ? w / 2 : w) / h, 0.1, 50);
        this._applyCameraPreset();
        this._bindPointerOrbit();
        this._attachHudOverlays();
        this._onResize = () => this.resize();
        window.addEventListener('resize', this._onResize);

        this._lastTs = performance.now();
        this._animate();
      } catch (err) {
        console.warn('3D WebGL fallback to poster:', err);
        this._renderPosterFallback();
      }
    }

    _renderPosterFallback() {
      if (!this.container) return;
      const fileMap = { press: 'press-3d.png', pull: 'pull-3d.png', squat: 'squat-3d.png', hinge: 'hinge-3d.png', curl: 'curl-3d.png' };
      const imgFile = fileMap[this.motionType] || 'press-3d.png';
      this.container.innerHTML = `
        <div style="position:relative;width:100%;height:100%;background:#0a0e17;">
          <img src="images/biomechanics/${imgFile}" alt="${this.exerciseName} 3D Biomechanics" style="width:100%;height:100%;object-fit:cover;display:block;">
        </div>
      `;
    }

    _initMaterials() {
      const grayTex = createMuscleTexture('#8c96a3', '#4b5563', true);
      const hotTex = createMuscleTexture('#ef6347', '#991b1b', true);
      this.mats = {
        muscleGray: new THREE.MeshStandardMaterial({ map: grayTex, roughness: 0.55, metalness: 0.08 }),
        muscleTarget: new THREE.MeshStandardMaterial({
          map: hotTex,
          color: 0xff7052,
          emissive: 0xc22719,
          emissiveIntensity: 0.45,
          roughness: 0.42,
          metalness: 0.06
        }),
        muscleSynergist: new THREE.MeshStandardMaterial({
          map: grayTex,
          color: 0xf4a28c,
          emissive: 0x9a3412,
          emissiveIntensity: 0.2,
          roughness: 0.48
        }),
        tendonWhite: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.48, metalness: 0.05 }),
        neutralSkin: new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.62, metalness: 0.08 }),
        shorts: new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.8 }),
        steelWhite: new THREE.MeshStandardMaterial({ color: 0xe5e7eb, roughness: 0.35, metalness: 0.25 }),
        chrome: new THREE.MeshStandardMaterial({ color: 0xd1d5db, roughness: 0.18, metalness: 0.88 }),
        ironPlate: new THREE.MeshStandardMaterial({ color: 0x1f242c, roughness: 0.45, metalness: 0.55 }),
        benchPad: new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.72, metalness: 0.1 }),
        guideGreen: new THREE.MeshBasicMaterial({ color: 0x22c55e, transparent: true, opacity: 0.78 }),
        guideRed: new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.78 })
      };
    }

    _buildScene(variant) {
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x0c1017);

      // Studio 3-point lighting matching Fitness Online videos
      const hemi = new THREE.HemisphereLight(0xf8fafc, 0x1e293b, 0.78);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffffff, 1.15);
      keyLight.position.set(3.2, 5.5, 4.2);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(1024, 1024);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x93c5fd, 0.55);
      rimLight.position.set(-3.5, 3.8, -3.5);
      scene.add(rimLight);

      // Dark gym floor & dark brick back wall
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(14, 14),
        new THREE.MeshStandardMaterial({ color: 0x181c23, roughness: 0.86 })
      );
      floor.rotation.x = -Math.PI / 2;
      floor.receiveShadow = true;
      scene.add(floor);

      const wall = new THREE.Mesh(
        new THREE.PlaneGeometry(12, 7),
        new THREE.MeshStandardMaterial({ map: createBrickWallTexture(), roughness: 0.9 })
      );
      wall.position.set(0, 3.4, -2.5);
      scene.add(wall);

      const rigs = {};
      if (this.motionType === 'press') {
        this._buildSmithBenchScene(scene, rigs, variant);
      } else if (this.motionType === 'pull') {
        this._buildLatPulldownScene(scene, rigs, variant);
      } else if (this.motionType === 'squat') {
        this._buildSquatRackScene(scene, rigs, variant);
      } else if (this.motionType === 'hinge') {
        this._buildHingeRdlScene(scene, rigs, variant);
      } else {
        this._buildCurlScene(scene, rigs, variant);
      }
      scene.userData.rigs = rigs;
      return scene;
    }

    _makeLimb(len, rTop, rBot, mat) {
      const geo = new THREE.CylinderGeometry(rTop, rBot, len, 14);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      return mesh;
    }

    _buildEcorcheTorsoAndHead(targetPec, targetBack, targetCore = false) {
      const root = new THREE.Group();

      // Pelvis / Shorts
      const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.28), this.mats.shorts);
      pelvis.position.y = 0.08;
      pelvis.castShadow = true;
      root.add(pelvis);

      // Lumbar / Core abdomen (six-pack muscle blocks + white linea alba tendon)
      const coreGroup = new THREE.Group();
      coreGroup.position.set(0, 0.33, 0);
      const coreMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(0.22, 0.19, 0.34, 14),
        targetCore ? this.mats.muscleTarget : this.mats.muscleGray
      );
      coreMesh.scale.set(1.08, 1, 0.72);
      coreMesh.castShadow = true;
      coreGroup.add(coreMesh);

      const lineaAlba = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.32, 0.03), this.mats.tendonWhite);
      lineaAlba.position.set(0, 0, 0.145);
      coreGroup.add(lineaAlba);
      root.add(coreGroup);

      // Ribcage / Chest + Back Lats
      const chestGroup = new THREE.Group();
      chestGroup.position.set(0, 0.64, 0);
      const ribCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.26, 0.21, 0.34, 14),
        targetBack ? this.mats.muscleTarget : this.mats.muscleGray
      );
      ribCore.scale.set(1.25, 1, 0.76);
      ribCore.castShadow = true;
      chestGroup.add(ribCore);

      // Left & Right Sculpted Pecs (glowing coral if targetPec)
      const pecMat = targetPec ? this.mats.muscleTarget : this.mats.muscleGray;
      [-1, 1].forEach(side => {
        const pec = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), pecMat);
        pec.scale.set(1.18, 0.85, 0.52);
        pec.position.set(side * 0.14, 0.05, 0.15);
        pec.castShadow = true;
        chestGroup.add(pec);

        // Tendinous sternal/clavicular insertion accents
        const ten = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.02), this.mats.tendonWhite);
        ten.position.set(side * 0.03, 0.04, 0.215);
        chestGroup.add(ten);

        // Sculpted Lat Wing
        const lat = new THREE.Mesh(
          new THREE.ConeGeometry(0.14, 0.36, 10),
          targetBack ? this.mats.muscleTarget : this.mats.muscleGray
        );
        lat.position.set(side * 0.24, -0.04, -0.05);
        lat.rotation.z = side * -0.25;
        lat.rotation.x = Math.PI;
        chestGroup.add(lat);
      });

      // Sternum + Collarbones (white tendon landmarks)
      const sternum = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.24, 0.03), this.mats.tendonWhite);
      sternum.position.set(0, 0.04, 0.2);
      chestGroup.add(sternum);

      // Neck & Silver Anatomical Head
      const neck = this._makeLimb(0.14, 0.075, 0.09, this.mats.muscleGray);
      neck.position.set(0, 0.24, -0.01);
      chestGroup.add(neck);

      const head = new THREE.Mesh(new THREE.SphereGeometry(0.145, 18, 16), this.mats.neutralSkin);
      head.scale.set(0.86, 1.12, 0.96);
      head.position.set(0, 0.41, 0.02);
      head.castShadow = true;
      chestGroup.add(head);

      root.add(chestGroup);
      return { root, coreGroup, chestGroup };
    }

    _buildArmRig(side, matsConfig) {
      const shoulder = new THREE.Group();
      const delt = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 12), matsConfig.delt || this.mats.muscleGray);
      delt.scale.set(1.05, 1.1, 1.0);
      shoulder.add(delt);

      const upperArm = this._makeLimb(0.36, 0.085, 0.072, matsConfig.upperArm || this.mats.muscleGray);
      upperArm.position.y = -0.18;
      shoulder.add(upperArm);

      if (matsConfig.bicepGlow) {
        const bicepPeak = new THREE.Mesh(new THREE.SphereGeometry(0.082, 12, 10), this.mats.muscleTarget);
        bicepPeak.scale.set(0.85, 1.35, 0.95);
        bicepPeak.position.set(0, -0.18, 0.04);
        shoulder.add(bicepPeak);
      }

      const elbowPivot = new THREE.Group();
      elbowPivot.position.set(0, -0.36, 0);
      const elbowTen = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 10), this.mats.tendonWhite);
      elbowPivot.add(elbowTen);

      const forearm = this._makeLimb(0.33, 0.068, 0.048, this.mats.muscleGray);
      forearm.position.y = -0.165;
      elbowPivot.add(forearm);

      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.058, 10, 10), this.mats.neutralSkin);
      hand.position.set(0, -0.35, 0);
      elbowPivot.add(hand);

      shoulder.add(elbowPivot);
      return { shoulder, elbowPivot, hand };
    }

    _buildLegRig(targetQuads, targetGlutes, targetHams) {
      const hip = new THREE.Group();
      const glute = new THREE.Mesh(
        new THREE.SphereGeometry(0.145, 14, 12),
        targetGlutes ? this.mats.muscleTarget : this.mats.muscleGray
      );
      glute.position.set(0, -0.02, -0.08);
      hip.add(glute);

      const thigh = this._makeLimb(0.46, 0.125, 0.095, targetQuads ? this.mats.muscleTarget : this.mats.muscleGray);
      thigh.position.y = -0.23;
      hip.add(thigh);

      if (targetHams) {
        const ham = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.065, 0.36, 10), this.mats.muscleTarget);
        ham.position.set(0, -0.23, -0.055);
        hip.add(ham);
      }

      // White Patellar Tendon
      const kneePivot = new THREE.Group();
      kneePivot.position.set(0, -0.46, 0);
      const kneeTen = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 10), this.mats.tendonWhite);
      kneePivot.add(kneeTen);

      const calf = this._makeLimb(0.44, 0.088, 0.055, this.mats.muscleGray);
      calf.position.y = -0.22;
      kneePivot.add(calf);

      const foot = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.22), this.mats.neutralSkin);
      foot.position.set(0, -0.45, 0.05);
      kneePivot.add(foot);

      hip.add(kneePivot);
      return { hip, kneePivot };
    }

    _buildSmithBenchScene(scene, rigs, variant) {
      // Matte White Steel Smith Machine Frame + Chrome Guide Rails (matching reference video)
      const postPositions = [[-1.08, -0.4], [1.08, -0.4], [-1.08, 0.72], [1.08, 0.72]];
      postPositions.forEach(([px, pz]) => {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.75, 0.11), this.mats.steelWhite);
        post.position.set(px, 1.375, pz);
        post.castShadow = true;
        scene.add(post);
      });
      // Base + Top crossbars
      [-1.08, 1.08].forEach(px => {
        const base = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 1.5), this.mats.steelWhite);
        base.position.set(px, 0.045, 0.16);
        scene.add(base);
        const top = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 1.24), this.mats.steelWhite);
        top.position.set(px, 2.72, 0.16);
        scene.add(top);
        // Chrome vertical guide rods
        const rail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 2.65, 12), this.mats.chrome);
        rail.position.set(px * 0.9, 1.35, 0.14);
        scene.add(rail);
      });
      const topRear = new THREE.Mesh(new THREE.BoxGeometry(2.26, 0.11, 0.11), this.mats.steelWhite);
      topRear.position.set(0, 2.72, -0.4);
      scene.add(topRear);

      // Adjustable Incline Bench (Black Leather Pads on White Steel Spine)
      const benchGroup = new THREE.Group();
      const bSpine = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.09, 1.35), this.mats.steelWhite);
      bSpine.position.set(0, 0.22, 0.25);
      benchGroup.add(bSpine);

      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.085, 0.42), this.mats.benchPad);
      seat.position.set(0, 0.56, 0.46);
      seat.castShadow = true;
      benchGroup.add(seat);

      const backRest = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.09, 0.95), this.mats.benchPad);
      backRest.position.set(0, 0.86, -0.08);
      backRest.rotation.x = 0.62; // ~35° Incline angle
      backRest.castShadow = true;
      benchGroup.add(backRest);
      scene.add(benchGroup);

      // Seated Ecorche Figure (Target: Upper & Mid Pecs + Front Delts glowing coral!)
      const torso = this._buildEcorcheTorsoAndHead(true, false);
      torso.root.position.set(0, 0.64, 0.34);
      torso.root.rotation.x = -0.92; // Leaning smoothly onto 35° backrest
      scene.add(torso.root);

      const leftLeg = this._buildLegRig(false, false, false);
      leftLeg.hip.position.set(-0.18, 0.58, 0.5);
      leftLeg.hip.rotation.x = -1.25;
      leftLeg.hip.rotation.z = -0.18;
      leftLeg.kneePivot.rotation.x = 1.25;
      scene.add(leftLeg.hip);

      const rightLeg = this._buildLegRig(false, false, false);
      rightLeg.hip.position.set(0.18, 0.58, 0.5);
      rightLeg.hip.rotation.x = -1.25;
      rightLeg.hip.rotation.z = 0.18;
      rightLeg.kneePivot.rotation.x = 1.25;
      scene.add(rightLeg.hip);

      const leftArm = this._buildArmRig(-1, { delt: this.mats.muscleSynergist });
      const rightArm = this._buildArmRig(1, { delt: this.mats.muscleSynergist });
      torso.chestGroup.add(leftArm.shoulder);
      torso.chestGroup.add(rightArm.shoulder);
      leftArm.shoulder.position.set(-0.34, 0.1, 0.04);
      rightArm.shoulder.position.set(0.34, 0.1, 0.04);

      // Smith Barbell + Black Weight Plates riding vertical rails
      const barGroup = new THREE.Group();
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 2.55, 16), this.mats.chrome);
      bar.rotation.z = Math.PI / 2;
      bar.castShadow = true;
      barGroup.add(bar);

      [-1.12, 1.12].forEach(px => {
        const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.075, 24), this.mats.ironPlate);
        plate.rotation.z = Math.PI / 2;
        plate.position.x = px;
        plate.castShadow = true;
        barGroup.add(plate);
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.085, 14), this.mats.chrome);
        rim.rotation.z = Math.PI / 2;
        rim.position.x = px;
        barGroup.add(rim);
      });
      barGroup.position.set(0, 1.48, 0.14);
      scene.add(barGroup);

      // Subtle guide indicator bar (red X wrong vs green ✓ right path line)
      const pathLine = new THREE.Mesh(
        new THREE.BoxGeometry(0.02, 0.55, 0.02),
        variant === 'wrong' ? this.mats.guideRed : this.mats.guideGreen
      );
      pathLine.position.set(0, 1.5, -0.05);
      scene.add(pathLine);

      rigs.barGroup = barGroup;
      rigs.leftArm = leftArm;
      rigs.rightArm = rightArm;
      rigs.variant = variant;
    }

    _buildLatPulldownScene(scene, rigs, variant) {
      // Matte White Lat Tower + Pulley + Black Weight Stack + Knee Pad
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.75, 0.14), this.mats.steelWhite);
      tower.position.set(0, 1.375, -0.85);
      scene.add(tower);
      const topBoom = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 1.15), this.mats.steelWhite);
      topBoom.position.set(0, 2.7, -0.34);
      scene.add(topBoom);
      const pulley = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 16), this.mats.chrome);
      pulley.rotation.z = Math.PI / 2;
      pulley.position.set(0, 2.66, 0.18);
      scene.add(pulley);

      const stack = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.72, 0.3), this.mats.ironPlate);
      stack.position.set(0, 0.65, -0.85);
      scene.add(stack);

      const seat = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.44), this.mats.benchPad);
      seat.position.set(0, 0.58, 0.25);
      scene.add(seat);
      const seatPost = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.58, 0.1), this.mats.steelWhite);
      seatPost.position.set(0, 0.29, 0.25);
      scene.add(seatPost);

      const torso = this._buildEcorcheTorsoAndHead(false, true);
      torso.root.position.set(0, 0.65, 0.24);
      scene.add(torso.root);

      const leftLeg = this._buildLegRig(false, false, false);
      leftLeg.hip.position.set(-0.16, 0.6, 0.25);
      leftLeg.hip.rotation.x = -1.42;
      leftLeg.kneePivot.rotation.x = 1.42;
      scene.add(leftLeg.hip);
      const rightLeg = this._buildLegRig(false, false, false);
      rightLeg.hip.position.set(0.16, 0.6, 0.25);
      rightLeg.hip.rotation.x = -1.42;
      rightLeg.kneePivot.rotation.x = 1.42;
      scene.add(rightLeg.hip);

      const leftArm = this._buildArmRig(-1, { upperArm: this.mats.muscleSynergist });
      const rightArm = this._buildArmRig(1, { upperArm: this.mats.muscleSynergist });
      torso.chestGroup.add(leftArm.shoulder);
      torso.chestGroup.add(rightArm.shoulder);
      leftArm.shoulder.position.set(-0.34, 0.1, 0);
      rightArm.shoulder.position.set(0.34, 0.1, 0);

      const barGroup = new THREE.Group();
      const latBar = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.35, 14), this.mats.chrome);
      latBar.rotation.z = Math.PI / 2;
      barGroup.add(latBar);
      const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 1.2, 8), this.mats.chrome);
      cable.position.y = 0.6;
      barGroup.add(cable);
      barGroup.position.set(0, 2.0, 0.22);
      scene.add(barGroup);

      rigs.torso = torso;
      rigs.barGroup = barGroup;
      rigs.stack = stack;
      rigs.leftArm = leftArm;
      rigs.rightArm = rightArm;
      rigs.variant = variant;
    }

    _buildSquatRackScene(scene, rigs, variant) {
      // Matte White Squat Rack + Chrome Rails
      [[-1.02, -0.25], [1.02, -0.25]].forEach(([px, pz]) => {
        const upright = new THREE.Mesh(new THREE.BoxGeometry(0.11, 2.75, 0.11), this.mats.steelWhite);
        upright.position.set(px, 1.375, pz);
        scene.add(upright);
      });
      const athleteRoot = new THREE.Group();
      const torso = this._buildEcorcheTorsoAndHead(false, false, true);
      torso.root.position.set(0, 0.98, 0.1);
      athleteRoot.add(torso.root);

      const leftLeg = this._buildLegRig(true, true, false);
      const rightLeg = this._buildLegRig(true, true, false);
      leftLeg.hip.position.set(-0.18, 0.94, 0.1);
      rightLeg.hip.position.set(0.18, 0.94, 0.1);
      athleteRoot.add(leftLeg.hip, rightLeg.hip);

      const barGroup = new THREE.Group();
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 2.45, 16), this.mats.chrome);
      bar.rotation.z = Math.PI / 2;
      barGroup.add(bar);
      [-1.08, 1.08].forEach(px => {
        const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.32, 0.08, 22), this.mats.ironPlate);
        pl.rotation.z = Math.PI / 2;
        pl.position.x = px;
        barGroup.add(pl);
      });
      barGroup.position.set(0, 1.66, 0.04);
      athleteRoot.add(barGroup);
      scene.add(athleteRoot);

      rigs.athleteRoot = athleteRoot;
      rigs.torso = torso;
      rigs.leftLeg = leftLeg;
      rigs.rightLeg = rightLeg;
      rigs.barGroup = barGroup;
      rigs.variant = variant;
    }

    _buildHingeRdlScene(scene, rigs, variant) {
      const torso = this._buildEcorcheTorsoAndHead(false, true);
      torso.root.position.set(0, 0.98, 0.05);
      scene.add(torso.root);

      const leftLeg = this._buildLegRig(false, true, true);
      const rightLeg = this._buildLegRig(false, true, true);
      leftLeg.hip.position.set(-0.17, 0.94, 0.05);
      rightLeg.hip.position.set(0.17, 0.94, 0.05);
      scene.add(leftLeg.hip, rightLeg.hip);

      const leftArm = this._buildArmRig(-1, {});
      const rightArm = this._buildArmRig(1, {});
      torso.chestGroup.add(leftArm.shoulder, rightArm.shoulder);
      leftArm.shoulder.position.set(-0.33, 0.08, 0.02);
      rightArm.shoulder.position.set(0.33, 0.08, 0.02);

      const barGroup = new THREE.Group();
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.024, 2.3, 14), this.mats.chrome);
      bar.rotation.z = Math.PI / 2;
      barGroup.add(bar);
      [-1.0, 1.0].forEach(px => {
        const pl = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 0.075, 22), this.mats.ironPlate);
        pl.rotation.z = Math.PI / 2;
        pl.position.x = px;
        barGroup.add(pl);
      });
      scene.add(barGroup);

      rigs.torso = torso;
      rigs.leftLeg = leftLeg;
      rigs.rightLeg = rightLeg;
      rigs.leftArm = leftArm;
      rigs.rightArm = rightArm;
      rigs.barGroup = barGroup;
      rigs.variant = variant;
    }

    _buildCurlScene(scene, rigs, variant) {
      const torso = this._buildEcorcheTorsoAndHead(false, false);
      torso.root.position.set(0, 0.96, 0);
      scene.add(torso.root);

      const leftLeg = this._buildLegRig(false, false, false);
      const rightLeg = this._buildLegRig(false, false, false);
      leftLeg.hip.position.set(-0.17, 0.92, 0);
      rightLeg.hip.position.set(0.17, 0.92, 0);
      scene.add(leftLeg.hip, rightLeg.hip);

      const leftArm = this._buildArmRig(-1, { bicepGlow: true });
      const rightArm = this._buildArmRig(1, { bicepGlow: true });
      torso.chestGroup.add(leftArm.shoulder, rightArm.shoulder);
      leftArm.shoulder.position.set(-0.33, 0.1, 0);
      rightArm.shoulder.position.set(0.33, 0.1, 0);

      // Chrome EZ-Bar / Dumbbells held in hands
      [leftArm.hand, rightArm.hand].forEach(hand => {
        const db = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.24, 14), this.mats.ironPlate);
        db.rotation.z = Math.PI / 2;
        hand.add(db);
      });

      rigs.torso = torso;
      rigs.leftArm = leftArm;
      rigs.rightArm = rightArm;
      rigs.variant = variant;
    }

    _updateAnimation(repPhase) {
      // Smooth sinusoidal cycle 0..1 (0 = top lockout / start, 1 = bottom stretch / contraction peak)
      const s = 0.5 - 0.5 * Math.cos(repPhase);

      [this.sceneWrong, this.sceneRight].forEach(sc => {
        const r = sc?.userData?.rigs;
        if (!r) return;
        const isWrong = r.variant === 'wrong';

        if (this.motionType === 'press') {
          const barY = 1.68 - s * 0.44;
          r.barGroup.position.y = barY;
          // Wrong: elbows flared 90° out sideways; Right: tucked cleanly 45° forward
          const flareZ = isWrong ? (0.45 + s * 0.65) : (0.18 + s * 0.28);
          const rotX = isWrong ? (-1.85 + s * 0.35) : (-1.65 + s * 0.55);
          r.leftArm.shoulder.rotation.set(rotX, 0, -flareZ);
          r.rightArm.shoulder.rotation.set(rotX, 0, flareZ);
          r.leftArm.elbowPivot.rotation.set(-s * (isWrong ? 1.45 : 1.55), 0, isWrong ? 0.35 : 0.05);
          r.rightArm.elbowPivot.rotation.set(-s * (isWrong ? 1.45 : 1.55), 0, isWrong ? -0.35 : -0.05);
        } else if (this.motionType === 'pull') {
          r.barGroup.position.y = 2.08 - s * 0.62;
          r.stack.position.y = 0.65 + s * 0.45;
          r.torso.root.rotation.x = isWrong ? (-0.08 - s * 0.48) : (-0.18 - s * 0.08);
          r.leftArm.shoulder.rotation.set(-2.7 + s * 1.4, 0, -0.35 - s * 0.35);
          r.rightArm.shoulder.rotation.set(-2.7 + s * 1.4, 0, 0.35 + s * 0.35);
          r.leftArm.elbowPivot.rotation.set(-0.2 - s * 1.35, 0, 0);
          r.rightArm.elbowPivot.rotation.set(-0.2 - s * 1.35, 0, 0);
        } else if (this.motionType === 'squat') {
          const depth = s * 0.42;
          r.torso.root.position.y = 0.98 - depth;
          r.torso.root.rotation.x = s * (isWrong ? 0.48 : 0.24);
          r.barGroup.position.y = 1.66 - depth;
          r.leftLeg.hip.position.y = 0.94 - depth;
          r.rightLeg.hip.position.y = 0.94 - depth;
          r.leftLeg.hip.rotation.x = -s * 1.35;
          r.rightLeg.hip.rotation.x = -s * 1.35;
          // Wrong: knees cave inward (valgus)
          r.leftLeg.hip.rotation.z = isWrong ? (s * 0.28) : (-s * 0.14);
          r.rightLeg.hip.rotation.z = isWrong ? (-s * 0.28) : (s * 0.14);
          r.leftLeg.kneePivot.rotation.x = s * 1.45;
          r.rightLeg.kneePivot.rotation.x = s * 1.45;
        } else if (this.motionType === 'hinge') {
          r.torso.root.rotation.x = s * (isWrong ? 1.28 : 1.05);
          if (isWrong) r.torso.chestGroup.rotation.x = s * 0.38; // Visible lumbar rounding
          r.leftLeg.hip.rotation.x = -s * 0.22;
          r.rightLeg.hip.rotation.x = -s * 0.22;
          r.leftLeg.kneePivot.rotation.x = s * 0.22;
          r.rightLeg.kneePivot.rotation.x = s * 0.22;
          r.leftArm.shoulder.rotation.x = -r.torso.root.rotation.x + (isWrong ? 0.15 : 0);
          r.rightArm.shoulder.rotation.x = -r.torso.root.rotation.x + (isWrong ? 0.15 : 0);
          r.barGroup.position.set(0, 0.96 - s * 0.48, (isWrong ? 0.44 : 0.26));
        } else {
          // Bicep curl: Wrong swings torso & elbows forward; Right pins elbows rigidly
          r.torso.root.rotation.x = isWrong ? (-s * 0.26) : 0;
          r.leftArm.shoulder.rotation.x = isWrong ? (-s * 0.55) : -0.05;
          r.rightArm.shoulder.rotation.x = isWrong ? (-s * 0.55) : -0.05;
          r.leftArm.elbowPivot.rotation.x = -s * 1.95;
          r.rightArm.elbowPivot.rotation.x = -s * 1.95;
        }
      });

      // Subtle glowing pulse on target coral muscles
      const glowPulse = 0.35 + 0.35 * s;
      if (this.mats?.muscleTarget) {
        this.mats.muscleTarget.emissiveIntensity = glowPulse;
      }
    }

    _applyCameraPreset() {
      if (this.cameraPreset === 'front') {
        this.orbitYaw = 0.0;
        this.orbitPitch = 0.24;
      } else if (this.cameraPreset === 'side') {
        this.orbitYaw = 1.42;
        this.orbitPitch = 0.22;
      } else {
        this.orbitYaw = 0.54;
        this.orbitPitch = 0.32;
      }
    }

    setCameraPreset(preset) {
      this.cameraPreset = preset;
      this._applyCameraPreset();
    }

    setSplitMode(enabled) {
      this.splitMode = Boolean(enabled);
      this._updateOverlayLabels();
      this.resize();
    }

    togglePlay() {
      this.paused = !this.paused;
      return !this.paused;
    }

    _bindPointerOrbit() {
      const dom = this.renderer.domElement;
      let dragging = false;
      let lastX = 0;
      let lastY = 0;
      dom.addEventListener('pointerdown', e => {
        dragging = true;
        lastX = e.clientX;
        lastY = e.clientY;
        dom.style.cursor = 'grabbing';
      });
      window.addEventListener('pointermove', e => {
        if (!dragging || this.disposed) return;
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        this.orbitYaw -= dx * 0.01;
        this.orbitPitch = Math.max(0.08, Math.min(0.85, this.orbitPitch + dy * 0.008));
      });
      window.addEventListener('pointerup', () => {
        dragging = false;
        if (dom) dom.style.cursor = 'grab';
      });
    }

    _attachHudOverlays() {
      this.container.style.position = 'relative';
      const hud = document.createElement('div');
      hud.id = 'fyn3dHudLayer';
      hud.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:3;';
      this.container.appendChild(hud);
      this._hud = hud;
      this._updateOverlayLabels();
    }

    _updateOverlayLabels() {
      if (!this._hud) return;
      const stepLabels = [
        '1/4 SETUP • ANCHOR JOINTS & SCAPULAE',
        '2/4 ECCENTRIC • 3s CONTROLLED LOWERING',
        '3/4 PEAK TENSION • TARGET MUSCLE FIRE',
        '4/4 DRIVE • FULL CONTROLLED LOCKOUT'
      ];
      const badge = stepLabels[this.activeStep % 4];
      if (this.splitMode) {
        this._hud.innerHTML = `
          <div style="position:absolute;top:0;bottom:0;left:50%;width:2px;background:rgba(255,255,255,0.65);transform:translateX(-50%);"></div>
          <div style="position:absolute;top:10px;left:12px;width:28px;height:28px;border-radius:50%;background:rgba(239,68,68,0.2);border:2px solid #ef4444;color:#ef4444;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:14px;">✕</div>
          <div style="position:absolute;top:10px;right:12px;width:28px;height:28px;border-radius:50%;background:rgba(34,197,94,0.22);border:2px solid #22c55e;color:#22c55e;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:14px;">✓</div>
          <div style="position:absolute;top:11px;left:46px;font-family:ui-monospace,monospace;font-size:9px;font-weight:800;color:#fca5a5;letter-spacing:0.06em;">WRONG FORM</div>
          <div style="position:absolute;top:11px;right:46px;font-family:ui-monospace,monospace;font-size:9px;font-weight:800;color:#86efac;letter-spacing:0.06em;">CORRECT FORM</div>
          <div style="position:absolute;bottom:10px;left:50%;transform:translateX(-50%);padding:4px 12px;border-radius:999px;background:rgba(11,15,25,0.9);border:1.5px solid rgba(56,189,248,0.75);color:#f8fafc;font-family:ui-monospace,monospace;font-size:10px;font-weight:800;white-space:nowrap;">${badge}</div>
        `;
      } else {
        this._hud.innerHTML = `
          <div style="position:absolute;top:10px;left:12px;padding:3px 9px;border-radius:999px;background:rgba(11,15,25,0.85);border:1px solid rgba(244,63,94,0.65);color:#fda4af;font-family:ui-monospace,monospace;font-size:9px;font-weight:800;">● TARGET: ${String(this.primaryMuscle).toUpperCase()}</div>
          <div style="position:absolute;top:10px;right:12px;padding:3px 9px;border-radius:999px;background:rgba(11,15,25,0.85);border:1px solid rgba(56,189,248,0.55);color:#7dd3fc;font-family:ui-monospace,monospace;font-size:9px;font-weight:800;">DRAG TO ORBIT 360°</div>
          <div style="position:absolute;bottom:10px;left:50%;transform:translateX(-50%);padding:4px 12px;border-radius:999px;background:rgba(11,15,25,0.9);border:1.5px solid rgba(56,189,248,0.75);color:#f8fafc;font-family:ui-monospace,monospace;font-size:10px;font-weight:800;white-space:nowrap;">${badge}</div>
        `;
      }
    }

    resize() {
      if (!this.renderer || !this.container) return;
      const w = Math.max(320, this.container.clientWidth || 560);
      const h = Math.max(240, this.container.clientHeight || 320);
      this.renderer.setSize(w, h);
    }

    _animate() {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(() => this._animate());

      const now = performance.now();
      const dt = Math.min(0.05, (now - this._lastTs) / 1000);
      this._lastTs = now;

      if (!this.paused) {
        this.phase += dt * 2.4;
        const stepIdx = Math.floor(((this.phase % (Math.PI * 2)) / (Math.PI * 2)) * 4);
        if (stepIdx !== this.activeStep) {
          this.activeStep = stepIdx;
          this._updateOverlayLabels();
        }
      }

      this._updateAnimation(this.phase);

      const size = new THREE.Vector2();
      this.renderer.getSize(size);
      const w = size.x;
      const h = size.y;

      const dist = 3.9;
      const targetY = this.motionType === 'squat' || this.motionType === 'hinge' || this.motionType === 'curl' ? 1.22 : 1.15;
      const camX = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * dist;
      const camY = targetY + Math.sin(this.orbitPitch) * dist;
      const camZ = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * dist;
      this.camera.position.set(camX, camY, camZ);
      this.camera.lookAt(0, targetY, 0.1);

      if (this.splitMode) {
        const half = Math.floor(w / 2);
        this.camera.aspect = half / h;
        this.camera.updateProjectionMatrix();

        // Left: Incorrect Form (X)
        this.renderer.setViewport(0, 0, half, h);
        this.renderer.setScissor(0, 0, half, h);
        this.renderer.render(this.sceneWrong, this.camera);

        // Right: Correct Form (✓)
        this.renderer.setViewport(half, 0, w - half, h);
        this.renderer.setScissor(half, 0, w - half, h);
        this.renderer.render(this.sceneRight, this.camera);
      } else {
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        this.renderer.setViewport(0, 0, w, h);
        this.renderer.setScissor(0, 0, w, h);
        this.renderer.render(this.sceneRight, this.camera);
      }
    }

    dispose() {
      this.disposed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      if (this._onResize) window.removeEventListener('resize', this._onResize);
      try { this.renderer?.dispose(); } catch (_) {}
    }
  }

  global.FynBiomech3DPlayer = FynBiomech3DPlayer;
})(window);
