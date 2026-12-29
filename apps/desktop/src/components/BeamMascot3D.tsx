import { useEffect, useRef, type RefObject } from "react";
import * as THREE from "three";
import gsap from "gsap";

interface BeamMascot3DProps {
  dark: boolean;
  activeStreams?: number;
  scrollContainerRef?: RefObject<HTMLElement | null>;
  className?: string;
}

type Vec3 = [number, number, number];

function pushTri(arr: number[], a: Vec3, b: Vec3, c: Vec3) {
  arr.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
}

function mirrorX(v: Vec3): Vec3 {
  return [-v[0], v[1], v[2]];
}

function pushSymTri(arr: number[], a: Vec3, b: Vec3, c: Vec3) {
  pushTri(arr, a, b, c);
  // Mirror with reversed winding for left half
  pushTri(arr, mirrorX(a), mirrorX(c), mirrorX(b));
}

function buildFacetGeo(verts: number[]): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3));
  geo.computeVertexNormals();
  return geo;
}

export function BeamMascot3D({
  dark,
  activeStreams = 0,
  scrollContainerRef,
  className = "w-32 h-32 sm:w-36 sm:h-36",
}: BeamMascot3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef(activeStreams);
  activeRef.current = activeStreams;

  const wolfGroupRef = useRef<THREE.Group | null>(null);
  const darkRef = useRef(dark);
  darkRef.current = dark;
  const themeRefs = useRef<{
    primaryMat: THREE.MeshStandardMaterial;
    accentMat: THREE.MeshStandardMaterial;
    darkMat: THREE.MeshStandardMaterial;
    eyeMat: THREE.MeshBasicMaterial;
    wireMat: THREE.MeshBasicMaterial;
    ambient: THREE.AmbientLight;
    keyLight: THREE.DirectionalLight;
    rimLight: THREE.DirectionalLight;
  } | null>(null);

  useEffect(() => {
    const r = themeRefs.current;
    if (!r) return;
    r.ambient.intensity = dark ? 0.75 : 1.05;
    r.keyLight.intensity = dark ? 2.1 : 1.75;
    r.rimLight.intensity = dark ? 2.4 : 1.4;
    r.primaryMat.color.setHex(dark ? 0x272a33 : 0xe4e4e7);
    r.primaryMat.metalness = dark ? 0.35 : 0.18;
    r.accentMat.color.setHex(dark ? 0x10b981 : 0x059669);
    r.accentMat.emissive.setHex(dark ? 0x064e3b : 0x022c22);
    r.darkMat.color.setHex(dark ? 0x0b0d12 : 0x27272a);
    r.eyeMat.color.setHex(dark ? 0x6ee7b7 : 0x34d399);
    r.wireMat.color.setHex(dark ? 0x34d399 : 0x059669);
    r.wireMat.opacity = dark ? 0.12 : 0.08;
  }, [dark]);

  const handleBoop = () => {
    const g = wolfGroupRef.current;
    if (!g) return;
    gsap.killTweensOf(g.scale);
    gsap.fromTo(
      g.scale,
      { x: 1, y: 1, z: 1 },
      { x: 1.14, y: 1.14, z: 1.14, duration: 0.16, yoyo: true, repeat: 1, ease: "power2.out" }
    );
    gsap.to(g.rotation, {
      y: g.rotation.y + Math.PI * 2,
      duration: 0.72,
      ease: "back.out(1.4)",
    });
  };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "high-performance" });
    } catch {
      return;
    }

    const width = Math.max(120, el.clientWidth);
    const height = Math.max(120, el.clientHeight);
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
    camera.position.set(0, 0.12, 4.65);

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    // Three-point faceted studio lighting (gives MetaMask-style crisp polygon planes)
    const ambient = new THREE.AmbientLight(0xffffff, dark ? 0.75 : 1.05);
    scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, dark ? 2.1 : 1.75);
    keyLight.position.set(2.5, 3.6, 4.2);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x34d399, dark ? 2.4 : 1.4);
    rimLight.position.set(-3.2, 1.4, -2.0);
    scene.add(rimLight);

    const bounceLight = new THREE.PointLight(0x10b981, dark ? 2.2 : 0.9, 10);
    bounceLight.position.set(0, -1.6, 2.5);
    scene.add(bounceLight);

    const mascot = new THREE.Group();
    wolfGroupRef.current = mascot;
    scene.add(mascot);

    // Low-poly wolf landmarks (Right half x >= 0, mirrored to Left half)
    const crownCenter: Vec3 = [0, 0.90, -0.14];
    const foreheadTop: Vec3 = [0, 0.76, 0.42];
    const backTop: Vec3 = [0, 0.44, -0.74];
    const browMid: Vec3 = [0, 0.44, 0.72];
    const browOuter: Vec3 = [0.48, 0.46, 0.44];
    const temple: Vec3 = [0.68, 0.50, 0.04];
    const cheekUpper: Vec3 = [0.90, 0.14, 0.18];
    const cheekMid: Vec3 = [0.80, -0.22, 0.28];
    const cheekBack: Vec3 = [0.62, 0.02, -0.44];
    const jawSide: Vec3 = [0.46, -0.54, 0.16];
    const chin: Vec3 = [0, -0.76, 0.48];
    const jawBack: Vec3 = [0, -0.56, -0.44];
    const snoutBridge: Vec3 = [0, 0.22, 0.92];
    const snoutSide: Vec3 = [0.34, 0.04, 0.68];
    const snoutTipTop: Vec3 = [0, 0.06, 1.24];
    const noseBottom: Vec3 = [0, -0.16, 1.14];
    const mouthCorner: Vec3 = [0.28, -0.26, 0.58];
    const earBaseInner: Vec3 = [0.24, 0.78, 0.10];
    const earBaseOuter: Vec3 = [0.68, 0.54, 0.02];
    const earBaseBack: Vec3 = [0.48, 0.58, -0.36];
    const earTip: Vec3 = [0.74, 1.36, -0.04];

    const primaryVerts: number[] = [];
    const accentVerts: number[] = [];
    const darkVerts: number[] = [];
    const eyeVerts: number[] = [];

    // Crown & Cheek structural armor
    pushSymTri(primaryVerts, crownCenter, foreheadTop, earBaseInner);
    pushSymTri(primaryVerts, crownCenter, earBaseInner, earBaseBack);
    pushSymTri(primaryVerts, crownCenter, earBaseBack, backTop);
    pushSymTri(primaryVerts, foreheadTop, browOuter, temple);
    pushSymTri(primaryVerts, foreheadTop, temple, earBaseInner);
    pushSymTri(primaryVerts, temple, cheekUpper, earBaseOuter);
    pushSymTri(primaryVerts, temple, earBaseOuter, cheekBack);
    pushSymTri(primaryVerts, earBaseBack, earBaseOuter, cheekBack);
    pushSymTri(primaryVerts, cheekBack, backTop, jawBack);
    pushSymTri(primaryVerts, cheekBack, cheekUpper, cheekMid);
    pushSymTri(primaryVerts, cheekBack, cheekMid, jawBack);
    pushSymTri(primaryVerts, cheekMid, jawSide, jawBack);
    pushSymTri(primaryVerts, cheekUpper, browOuter, snoutSide);
    pushSymTri(primaryVerts, cheekUpper, snoutSide, cheekMid);
    pushSymTri(primaryVerts, cheekMid, snoutSide, mouthCorner);
    pushSymTri(primaryVerts, cheekMid, mouthCorner, jawSide);
    pushSymTri(primaryVerts, jawSide, mouthCorner, chin);

    // Outer Ear shell
    pushSymTri(primaryVerts, earBaseOuter, earBaseBack, earTip);
    pushSymTri(primaryVerts, earBaseInner, earBaseBack, earTip);

    // Emerald Prism Crest (Forehead diamond, brows, snout bridge, cheek flare)
    pushSymTri(accentVerts, foreheadTop, browMid, browOuter);
    pushSymTri(accentVerts, browMid, snoutBridge, browOuter);
    pushSymTri(accentVerts, browOuter, snoutBridge, snoutSide);
    pushSymTri(accentVerts, snoutBridge, snoutTipTop, snoutSide);

    // Inner Ear, Under-jaw, Nose Tip (Deep obsidian contrast)
    pushSymTri(darkVerts, earBaseInner, earBaseOuter, earTip);
    pushSymTri(darkVerts, snoutTipTop, noseBottom, snoutSide);
    pushSymTri(darkVerts, noseBottom, mouthCorner, snoutSide);
    pushSymTri(darkVerts, noseBottom, chin, mouthCorner);
    pushSymTri(darkVerts, jawSide, jawBack, chin);

    // Sharp Glowing Wolf Eyes nestled under brow ridge
    const eyeInner: Vec3 = [0.16, 0.25, 0.76];
    const eyeOuter: Vec3 = [0.46, 0.31, 0.52];
    const eyeBottom: Vec3 = [0.30, 0.14, 0.69];
    pushSymTri(eyeVerts, eyeInner, eyeOuter, eyeBottom);

    const primaryGeo = buildFacetGeo(primaryVerts);
    const accentGeo = buildFacetGeo(accentVerts);
    const darkGeo = buildFacetGeo(darkVerts);
    const eyeGeo = buildFacetGeo(eyeVerts);

    const primaryMat = new THREE.MeshStandardMaterial({
      color: dark ? 0x272a33 : 0xe4e4e7,
      roughness: 0.38,
      metalness: dark ? 0.35 : 0.18,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const accentMat = new THREE.MeshStandardMaterial({
      color: dark ? 0x10b981 : 0x059669,
      emissive: dark ? 0x064e3b : 0x022c22,
      emissiveIntensity: 0.35,
      roughness: 0.28,
      metalness: 0.25,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const darkMat = new THREE.MeshStandardMaterial({
      color: dark ? 0x0b0d12 : 0x27272a,
      roughness: 0.5,
      metalness: 0.2,
      flatShading: true,
      side: THREE.DoubleSide,
    });
    const eyeMat = new THREE.MeshBasicMaterial({
      color: dark ? 0x6ee7b7 : 0x34d399,
      side: THREE.DoubleSide,
    });

    mascot.add(new THREE.Mesh(primaryGeo, primaryMat));
    mascot.add(new THREE.Mesh(accentGeo, accentMat));
    mascot.add(new THREE.Mesh(darkGeo, darkMat));
    const eyeMesh = new THREE.Mesh(eyeGeo, eyeMat);
    eyeMesh.position.z = 0.015;
    mascot.add(eyeMesh);

    // Subtle crisp wireframe outline overlay for architectural polygon vibe
    const wireMat = new THREE.MeshBasicMaterial({
      color: dark ? 0x34d399 : 0x059669,
      wireframe: true,
      transparent: true,
      opacity: dark ? 0.12 : 0.08,
    });
    const wireMesh = new THREE.Mesh(primaryGeo, wireMat);
    wireMesh.scale.setScalar(1.004);
    mascot.add(wireMesh);

    themeRefs.current = {
      primaryMat,
      accentMat,
      darkMat,
      eyeMat,
      wireMat,
      ambient,
      keyLight,
      rimLight,
    };

    gsap.fromTo(
      mascot.scale,
      { x: 0.5, y: 0.5, z: 0.5 },
      { x: 1, y: 1, z: 1, duration: 0.85, ease: "elastic.out(1, 0.65)" }
    );

    // Cursor + touch + scroll target tracking
    const target = { yaw: 0, pitch: 0, scrollTilt: 0, scrollRoll: 0 };
    const current = { yaw: 0, pitch: 0, scrollTilt: 0, scrollRoll: 0 };

    const updateLookFromClientPoint = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      const centerX = rect.left + rect.width * 0.5;
      const centerY = rect.top + rect.height * 0.5;
      const normX = Math.max(-1.4, Math.min(1.4, (clientX - centerX) / Math.max(260, window.innerWidth * 0.45)));
      const normY = Math.max(-1.2, Math.min(1.2, (clientY - centerY) / Math.max(240, window.innerHeight * 0.45)));
      target.yaw = normX * 0.68;
      target.pitch = normY * 0.42;
    };

    const onPointerMove = (e: PointerEvent) => {
      updateLookFromClientPoint(e.clientX, e.clientY);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches[0]) {
        updateLookFromClientPoint(e.touches[0].clientX, e.touches[0].clientY);
      }
    };

    let lastScrollY = 0;
    const onScroll = () => {
      const scrollEl = scrollContainerRef?.current;
      const sy = scrollEl ? scrollEl.scrollTop : window.scrollY;
      const delta = Math.max(-80, Math.min(80, sy - lastScrollY));
      lastScrollY = sy;

      // Normalized scroll angle just like MetaMask mascot turning as you scroll down
      target.scrollTilt = Math.max(-0.35, Math.min(0.45, sy * 0.0014));
      target.scrollRoll = Math.max(-0.22, Math.min(0.22, delta * 0.005));
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: true });
    const scrollTarget: EventTarget = scrollContainerRef?.current || window;
    scrollTarget.addEventListener("scroll", onScroll, { passive: true });
    if (scrollTarget !== window) {
      window.addEventListener("scroll", onScroll, { passive: true });
    }

    const onResize = () => {
      if (!el || !renderer) return;
      const w = Math.max(100, el.clientWidth);
      const h = Math.max(100, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let t = 0;
    let prev = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      t += dt;

      // Decay scroll velocity roll smoothly back to 0
      target.scrollRoll *= Math.pow(0.08, dt);

      const ease = 1 - Math.pow(0.0018, dt);
      current.yaw += (target.yaw - current.yaw) * ease;
      current.pitch += (target.pitch - current.pitch) * ease;
      current.scrollTilt += (target.scrollTilt - current.scrollTilt) * ease;
      current.scrollRoll += (target.scrollRoll - current.scrollRoll) * ease;

      const idleBreathY = Math.sin(t * 2.1) * 0.04;
      const idleSwayY = Math.sin(t * 0.9) * 0.05;

      mascot.position.y = idleBreathY;
      mascot.rotation.y = current.yaw + idleSwayY + current.scrollTilt * 0.55;
      mascot.rotation.x = current.pitch + current.scrollTilt * 0.45;
      mascot.rotation.z = current.scrollRoll - current.yaw * 0.14;

      // Highlight eye brightness & rim light when transferring files
      const beaming = activeRef.current > 0;
      accentMat.emissiveIntensity = beaming ? 0.65 + Math.sin(t * 8) * 0.25 : 0.32;
      bounceLight.intensity = beaming ? 3.2 : darkRef.current ? 2.1 : 0.9;

      renderer?.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      themeRefs.current = null;
      cancelAnimationFrame(rafId);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("touchmove", onTouchMove);
      scrollTarget.removeEventListener("scroll", onScroll);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onResize);
      primaryGeo.dispose();
      accentGeo.dispose();
      darkGeo.dispose();
      eyeGeo.dispose();
      primaryMat.dispose();
      accentMat.dispose();
      darkMat.dispose();
      eyeMat.dispose();
      wireMat.dispose();
      renderer?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scrollContainerRef]);

  return (
    <div
      ref={hostRef}
      onClick={handleBoop}
      title="Move cursor or scroll — click to spin!"
      className={`cursor-pointer select-none shrink-0 ${className}`}
    />
  );
}
