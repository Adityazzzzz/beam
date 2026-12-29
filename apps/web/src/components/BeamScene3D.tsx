import { useEffect, useRef } from "react";
import * as THREE from "three";
import gsap from "gsap";

interface BeamScene3DProps {
  dark: boolean;
  activeStreams?: number;
  peerCount?: number;
}

export function BeamScene3D({ dark, activeStreams = 0, peerCount = 0 }: BeamScene3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const speedBoostRef = useRef(1);
  speedBoostRef.current = activeStreams > 0 ? 2.6 : peerCount > 0 ? 1.35 : 1;

  const matsRef = useRef<{
    coreMat: THREE.MeshBasicMaterial;
    ring1Mat: THREE.MeshBasicMaterial;
    ring2Mat: THREE.MeshBasicMaterial;
    pMat: THREE.PointsMaterial;
  } | null>(null);

  useEffect(() => {
    const mats = matsRef.current;
    if (!mats) return;
    mats.coreMat.color.setHex(dark ? 0x10b981 : 0x059669);
    mats.coreMat.opacity = dark ? 0.24 : 0.16;
    mats.ring1Mat.color.setHex(dark ? 0x34d399 : 0x10b981);
    mats.ring1Mat.opacity = dark ? 0.28 : 0.2;
    mats.ring2Mat.color.setHex(dark ? 0x38bdf8 : 0x0284c7);
    mats.ring2Mat.opacity = dark ? 0.18 : 0.14;
    mats.pMat.color.setHex(dark ? 0xa7f3d0 : 0x059669);
    mats.pMat.opacity = dark ? 0.45 : 0.35;
  }, [dark]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    let renderer: THREE.WebGLRenderer | null = null;
    try {
      renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: "low-power" });
    } catch {
      return;
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(48, el.clientWidth / Math.max(1, el.clientHeight), 0.1, 100);
    camera.position.z = 8.5;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(el.clientWidth, Math.max(1, el.clientHeight));
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const group = new THREE.Group();
    group.position.set(2.2, 0.3, -1);
    scene.add(group);

    const coreGeo = new THREE.IcosahedronGeometry(1.15, 1);
    const coreMat = new THREE.MeshBasicMaterial({
      color: dark ? 0x10b981 : 0x059669,
      wireframe: true,
      transparent: true,
      opacity: dark ? 0.24 : 0.16,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    group.add(coreMesh);

    const ring1Geo = new THREE.TorusGeometry(2.35, 0.018, 12, 80);
    const ring1Mat = new THREE.MeshBasicMaterial({
      color: dark ? 0x34d399 : 0x10b981,
      transparent: true,
      opacity: dark ? 0.28 : 0.2,
    });
    const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
    ring1.rotation.x = Math.PI / 2.6;
    ring1.rotation.y = 0.4;
    group.add(ring1);

    const ring2Geo = new THREE.TorusGeometry(3.2, 0.012, 12, 96);
    const ring2Mat = new THREE.MeshBasicMaterial({
      color: dark ? 0x38bdf8 : 0x0284c7,
      transparent: true,
      opacity: dark ? 0.18 : 0.14,
    });
    const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2.rotation.x = -Math.PI / 3.2;
    ring2.rotation.z = 0.6;
    group.add(ring2);

    const count = 110;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 16;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 10;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 8 - 1;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: dark ? 0xa7f3d0 : 0x059669,
      size: 0.055,
      transparent: true,
      opacity: dark ? 0.45 : 0.35,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    matsRef.current = { coreMat, ring1Mat, ring2Mat, pMat };

    gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 0.9, ease: "power2.out" });
    const breathTween = gsap.to(group.scale, {
      x: 1.07,
      y: 1.07,
      z: 1.07,
      duration: 3.4,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
    });

    const pointer = { x: 0, y: 0 };
    const onPointerMove = (e: PointerEvent) => {
      pointer.x = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
      pointer.y = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
    };
    window.addEventListener("pointermove", onPointerMove, { passive: true });

    const onResize = () => {
      if (!el || !renderer) return;
      const w = el.clientWidth;
      const h = Math.max(1, el.clientHeight);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", onResize);

    let rafId = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const mult = speedBoostRef.current;

      coreMesh.rotation.y += dt * 0.28 * mult;
      coreMesh.rotation.x += dt * 0.14 * mult;
      ring1.rotation.z += dt * 0.22 * mult;
      ring2.rotation.z -= dt * 0.16 * mult;
      particles.rotation.y += dt * 0.04 * mult;

      camera.position.x += (pointer.x * 0.45 - camera.position.x) * 0.04;
      camera.position.y += (-pointer.y * 0.35 - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);

      renderer?.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      matsRef.current = null;
      cancelAnimationFrame(rafId);
      breathTween.kill();
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("resize", onResize);
      coreGeo.dispose();
      coreMat.dispose();
      ring1Geo.dispose();
      ring1Mat.dispose();
      ring2Geo.dispose();
      ring2Mat.dispose();
      pGeo.dispose();
      pMat.dispose();
      renderer?.dispose();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden opacity-0"
    />
  );
}
