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
  speedBoostRef.current = activeStreams > 0 ? 2.5 : peerCount > 0 ? 1.35 : 1;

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
    camera.position.z = 9;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(el.clientWidth, Math.max(1, el.clientHeight));
    el.innerHTML = "";
    el.appendChild(renderer.domElement);

    const group = new THREE.Group();
    group.position.set(0.8, 0.6, -1.5);
    scene.add(group);

    const coreGeo = new THREE.IcosahedronGeometry(1.15, 1);
    const coreMat = new THREE.MeshBasicMaterial({
      color: dark ? 0x10b981 : 0x059669,
      wireframe: true,
      transparent: true,
      opacity: dark ? 0.2 : 0.14,
    });
    const coreMesh = new THREE.Mesh(coreGeo, coreMat);
    group.add(coreMesh);

    const ring1Geo = new THREE.TorusGeometry(2.3, 0.018, 10, 72);
    const ring1Mat = new THREE.MeshBasicMaterial({
      color: dark ? 0x34d399 : 0x10b981,
      transparent: true,
      opacity: dark ? 0.24 : 0.18,
    });
    const ring1 = new THREE.Mesh(ring1Geo, ring1Mat);
    ring1.rotation.x = Math.PI / 2.6;
    group.add(ring1);

    const ring2Geo = new THREE.TorusGeometry(3.1, 0.012, 10, 84);
    const ring2Mat = new THREE.MeshBasicMaterial({
      color: dark ? 0x38bdf8 : 0x0284c7,
      transparent: true,
      opacity: dark ? 0.16 : 0.12,
    });
    const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
    ring2.rotation.x = -Math.PI / 3.2;
    group.add(ring2);

    const count = 80;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 14;
      positions[i * 3 + 1] = (Math.random() - 0.5) * 12;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 6 - 1;
    }
    const pGeo = new THREE.BufferGeometry();
    pGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const pMat = new THREE.PointsMaterial({
      color: dark ? 0xa7f3d0 : 0x059669,
      size: 0.06,
      transparent: true,
      opacity: dark ? 0.4 : 0.3,
    });
    const particles = new THREE.Points(pGeo, pMat);
    scene.add(particles);

    gsap.fromTo(el, { opacity: 0 }, { opacity: 1, duration: 1.0, ease: "power2.out" });
    const breathTween = gsap.to(group.scale, {
      x: 1.06,
      y: 1.06,
      z: 1.06,
      duration: 3.6,
      repeat: -1,
      yoyo: true,
      ease: "sine.inOut",
    });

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

      coreMesh.rotation.y += dt * 0.25 * mult;
      coreMesh.rotation.x += dt * 0.12 * mult;
      ring1.rotation.z += dt * 0.2 * mult;
      ring2.rotation.z -= dt * 0.14 * mult;
      particles.rotation.y += dt * 0.035 * mult;

      renderer?.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      breathTween.kill();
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
  }, [dark]);

  return (
    <div
      ref={hostRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden opacity-0"
    />
  );
}
