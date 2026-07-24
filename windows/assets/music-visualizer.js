(() => {
  const runtime = ({
  mount({ host, config, window: runtimeWindow, document: runtimeDocument }) {
    const noop = { attach() {}, setActive() {}, destroy() {} };
    if (!host?.appendChild || !runtimeDocument?.createElement) return noop;
    const canvas = runtimeDocument.createElement("canvas");
    canvas.id = "codex-dream-skin-visualizer";
    canvas.setAttribute?.("aria-hidden", "true");
    const kind = "sonic-topography";
    const glCandidate = canvas.getContext?.(
      "webgl2",
      { alpha: false, antialias: false, powerPreference: "low-power" },
    );
    const gl = glCandidate?.createShader ? glCandidate : null;
    const context = gl ? null : canvas.getContext?.("2d", { alpha: false });
    if (!context && !gl) return noop;
    host.appendChild(canvas);

    const endpoint = String(config?.endpoint || "http://127.0.0.1:17861").replace(/\/$/, "");
    const sensitivity = Math.max(.25, Math.min(3, Number(config?.sensitivity) || 1));
    const reducedMotion = Boolean(runtimeWindow.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const maxFps = reducedMotion ? 12 : Math.max(12, Math.min(36, Number(config?.maxFps) || 30));
    const frameInterval = 1000 / maxFps;
    const scheduleTimeout = runtimeWindow.setTimeout?.bind(runtimeWindow) || setTimeout;
    const cancelTimeout = runtimeWindow.clearTimeout?.bind(runtimeWindow) || clearTimeout;
    const frameClock = () => runtimeWindow.performance?.now?.() ?? Date.now();
    const bands = new Array(64).fill(0);
    const smoothBands = new Array(64).fill(0);
    const ripples = [];
    const meteors = [];
    const streaks = Array.from({ length: 20 }, (_, index) => ({
      angle: ((index * 2.399963) % (Math.PI * 2)),
      depth: ((index * 37) % 97) / 97,
      speed: .15 + ((index * 17) % 23) / 70,
    }));
    const audio = {
      bass: 0,
      mid: 0,
      treble: 0,
      rms: 0,
      transient: 0,
      beat: false,
      playing: false,
      connected: false,
      receivedAt: 0,
    };
    let active = true;
    let destroyed = false;
    let frameHandle = null;
    let nextFrameAt = 0;
    let lastDrawAt = 0;
    let frameCount = 0;
    let fpsWindowStartedAt = Date.now();
    let fpsWindowFrames = 0;
    let measuredFps = 0;
    let lastBeat = 0;
    let pollTimer = null;
    let externalAudio = false;
    let audioFrameCount = 0;

    const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, Number(value) || 0));
    const hash = (x, y, seed = 0) => {
      const value = Math.sin(x * 127.1 + y * 311.7 + seed * 91.3) * 43758.5453123;
      return value - Math.floor(value);
    };
    const mix = (from, to, amount) => from + (to - from) * amount;

    // Sonic Topography WebGL adapter.
    // The frequency-region deformation, 168-unit instanced grid, tuned camera,
    // platter rotation, noise gate, and nocturnal palette are adapted from
    // yin-yizhen/sonic-topography (Non-Commercial Learning License). The React
    // UI, player, analytics, account integrations, and pointer controls are
    // intentionally excluded so this remains a non-interactive Codex backdrop.
    const createSonicRenderer = () => {
      if (!gl) return null;
      const vertexSource = `#version 300 es
        precision highp float;
        in vec3 aPosition;
        in vec3 aNormal;
        uniform float uTime;
        uniform float uAspect;
        uniform float uSubBass;
        uniform float uBass;
        uniform float uLowMid;
        uniform float uMid;
        uniform float uHighMid;
        uniform float uSmoothness;
        uniform float uDensity;
        uniform float uEnergy;
        uniform float uTransient;
        uniform vec4 uRipple;
        uniform int uGridSize;
        out float vElevation;
        out float vDistance;
        out float vRelativeY;
        out vec2 vInstancePos;
        out vec3 vNormal;
        out float vRipple;
        flat out float vRandom;

        vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
        vec2 mod289(vec2 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
        vec3 permute(vec3 x) { return mod289(((x * 34.0) + 1.0) * x); }
        float snoise(vec2 v) {
          const vec4 C = vec4(0.211324865405187, 0.366025403784439,
            -0.577350269189626, 0.024390243902439);
          vec2 i = floor(v + dot(v, C.yy));
          vec2 x0 = v - i + dot(i, C.xx);
          vec2 i1 = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
          vec4 x12 = x0.xyxy + C.xxzz;
          x12.xy -= i1;
          i = mod289(i);
          vec3 p = permute(permute(i.y + vec3(0.0, i1.y, 1.0)) +
            i.x + vec3(0.0, i1.x, 1.0));
          vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy),
            dot(x12.zw, x12.zw)), 0.0);
          m = m * m;
          m = m * m;
          vec3 x = 2.0 * fract(p * C.www) - 1.0;
          vec3 h = abs(x) - 0.5;
          vec3 ox = floor(x + 0.5);
          vec3 a0 = x - ox;
          m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
          vec3 g;
          g.x = a0.x * x0.x + h.x * x0.y;
          g.yz = a0.yz * x12.xz + h.yz * x12.yw;
          return 130.0 * dot(m, g);
        }
        float random(vec2 st) {
          return fract(sin(dot(st, vec2(12.9898, 78.233))) * 43758.5453123);
        }
        void main() {
          int gx = gl_InstanceID % uGridSize;
          int gz = gl_InstanceID / uGridSize;
          float grid = float(uGridSize);
          float spacing = 168.0 / grid;
          vec2 pos2D = (vec2(float(gx), float(gz)) - vec2((grid - 1.0) * 0.5)) * spacing;
          float centerDist = length(pos2D);
          float rnd = random(pos2D);
          vec2 movingPos = pos2D * 0.05 + vec2(uTime * 0.1, uTime * 0.05);
          float baseNoise = (snoise(movingPos) + 1.0) * 0.5;
          float wave = sin(pos2D.x * 0.15 + pos2D.y * 0.1 - uTime * 0.6) * 0.5 + 0.5;
          float globalFalloff = smoothstep(60.0, 30.0, centerDist);
          float idleElevation = mix(baseNoise, wave, uSmoothness * 0.5 + 0.2) * 0.8 * globalFalloff;
          float subLift = uSubBass * smoothstep(25.0, 0.0, centerDist) * 5.0;
          float bassNoise = snoise(pos2D * 0.1 - vec2(0.0, uTime * 0.2));
          float bassRegion = smoothstep(35.0, 5.0, centerDist + bassNoise * 5.0);
          float bassLift = uBass * bassRegion * smoothstep(0.0, 1.0, rnd + uDensity * 0.5) * 4.0;
          float lowMidNoise = snoise(pos2D * 0.05 + vec2(uTime * 0.1, 0.0));
          float lowMidLift = uLowMid * (lowMidNoise * 0.5 + 0.5) * 2.5;
          float riverFlow = sin(pos2D.x * 0.2 + pos2D.y * 0.2 +
            snoise(pos2D * 0.1) * 2.0 - uTime * 2.0);
          float midLift = uMid * max(0.0, riverFlow) * 3.0;
          float highMidLift = fract(rnd * 13.3) > 0.8
            ? uHighMid * smoothstep(10.0, 45.0, centerDist) * fract(rnd * 7.7) * 2.5
            : 0.0;
          float audioElevation = subLift + bassLift + lowMidLift + midLift + highMidLift;
          float spikeRnd = random(pos2D + vec2(floor(uTime * 1.5) * 17.0));
          if (spikeRnd > 0.993) audioElevation += uTransient * 9.0;
          audioElevation = max(0.0, audioElevation * globalFalloff - 0.2);

          float rippleAge = uTime - uRipple.z;
          float rippleRadius = rippleAge * 15.0;
          float rippleDelta = length(pos2D - uRipple.xy) - rippleRadius;
          float ripple = rippleAge >= 0.0 && rippleAge < 3.0
            ? exp(-(rippleDelta * rippleDelta) / 3.0) * exp(-rippleRadius / 17.0) * uRipple.w
            : 0.0;
          float elevation = idleElevation + audioElevation + ripple * 4.0;
          float relativeY = aPosition.y + 0.5;
          float totalHeight = 0.82 + elevation * 1.38;
          vec3 world = vec3(
            pos2D.x + aPosition.x * spacing * 0.68,
            relativeY * totalHeight,
            pos2D.y + aPosition.z * spacing * 0.68
          );
          float rotation = uTime * 0.15;
          float cs = cos(rotation);
          float sn = sin(rotation);
          world.xz = vec2(cs * world.x + sn * world.z, -sn * world.x + cs * world.z);
          vec3 normal = vec3(cs * aNormal.x + sn * aNormal.z, aNormal.y,
            -sn * aNormal.x + cs * aNormal.z);

          // Match the reference composition: a high three-quarter view keeps
          // the full topography readable while filling most of the viewport.
          const vec3 eye = vec3(-26.0, 48.0, 92.0);
          const vec3 target = vec3(0.0, 6.0, 0.0);
          vec3 forward = normalize(target - eye);
          vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
          vec3 cameraUp = cross(right, forward);
          vec3 relative = world - eye;
          vec3 view = vec3(dot(relative, right), dot(relative, cameraUp), -dot(relative, forward));
          const float nearPlane = 0.1;
          const float farPlane = 300.0;
          const float focal = 2.41421356237;
          gl_Position = vec4(
            view.x * focal / uAspect,
            view.y * focal,
            ((farPlane + nearPlane) / (nearPlane - farPlane)) * view.z +
              ((2.0 * farPlane * nearPlane) / (nearPlane - farPlane)),
            -view.z
          );
          vElevation = elevation;
          vDistance = centerDist;
          vRelativeY = relativeY;
          vInstancePos = pos2D;
          vNormal = normal;
          vRipple = clamp(ripple, 0.0, 1.0);
          vRandom = rnd;
        }
      `;
      const fragmentSource = `#version 300 es
        precision highp float;
        uniform float uTime;
        uniform float uPresence;
        uniform float uBrilliance;
        uniform float uAir;
        uniform float uWarmth;
        uniform float uBrightness;
        uniform float uSharpness;
        uniform vec3 uBaseColor1;
        uniform vec3 uBaseColor2;
        uniform vec3 uFogColor;
        uniform vec3 uCoolCore;
        uniform vec3 uCoolEdge;
        uniform vec3 uWarmCore;
        uniform vec3 uWarmEdge;
        uniform vec3 uRippleColor;
        uniform float uGlowIntensity;
        in float vElevation;
        in float vDistance;
        in float vRelativeY;
        in vec2 vInstancePos;
        in vec3 vNormal;
        in float vRipple;
        flat in float vRandom;
        out vec4 outColor;
        void main() {
          vec3 base1 = uBaseColor1;
          vec3 base2 = uBaseColor2;
          vec3 fogColor = uFogColor;
          vec3 coolCore = uCoolCore;
          vec3 coolEdge = uCoolEdge;
          vec3 warmCore = uWarmCore;
          vec3 warmEdge = uWarmEdge;
          vec3 rippleColor = uRippleColor;
          float normElevation = clamp(vElevation / 8.0, 0.0, 1.0);
          float centerDist = length(vInstancePos);
          float warmBlend = smoothstep(0.0, 1.0, uWarmth * 1.5 + (0.5 - centerDist / 80.0));
          vec3 zoneCore = mix(coolCore, warmCore, warmBlend);
          vec3 zoneEdge = mix(coolEdge, warmEdge, warmBlend);
          vec3 glow = mix(zoneCore, zoneEdge, fract(vRandom * 11.0));
          float distFade = 1.0 - smoothstep(40.0, 75.0, centerDist);
          glow = mix(glow, mix(coolCore, coolEdge, 0.45), uBrightness * 0.5);
          glow = mix(base2, glow, normElevation) * distFade * uGlowIntensity;
          glow = mix(glow, rippleColor, vRipple);
          bool isTop = vNormal.y > 0.5;
          vec3 color;
          if (isTop) {
            float topIntensity = smoothstep(0.0, 0.4, normElevation);
            float twinkle = smoothstep(60.0, 30.0, centerDist);
            if (fract(vRandom * 31.0) > 0.95 && normElevation < 0.1) {
              topIntensity += uAir * 1.7 * twinkle;
            }
            color = mix(base2, glow, topIntensity);
            float flashChance = smoothstep(0.3, 1.0, uPresence);
            if (fract(vRandom * 53.0) > 0.98 - flashChance * 0.1) {
              float flash = sin(uTime * 40.0 + vRandom * 100.0) * 0.5 + 0.5;
              color += mix(coolEdge, warmEdge, vRandom) *
                flash * uPresence * (1.0 + uSharpness * 1.5) * twinkle;
            }
            if (fract(vRandom * 89.0 + uTime * 2.0) > 0.985) {
              color += mix(coolCore, warmCore, warmBlend) * uBrilliance * 0.9;
            }
          } else {
            float verticalFalloff = mix(1.0, 3.0, uSharpness);
            float sideGlow = smoothstep(0.5 / verticalFalloff, 0.0, 1.0 - vRelativeY) * normElevation;
            color = mix(mix(base1, base2, vRelativeY * distFade), glow, sideGlow * 1.5);
          }
          color += rippleColor * vRipple * 0.6;
          float aerialFog = smoothstep(30.0, 72.0, vDistance);
          color = mix(color, fogColor, aerialFog * 0.72);
          outColor = vec4(color, 1.0);
        }
      `;
      const compile = (type, source) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          const detail = gl.getShaderInfoLog(shader) || "unknown shader error";
          gl.deleteShader(shader);
          throw new Error(detail);
        }
        return shader;
      };
      const vertexShader = compile(gl.VERTEX_SHADER, vertexSource);
      const fragmentShader = compile(gl.FRAGMENT_SHADER, fragmentSource);
      const program = gl.createProgram();
      gl.attachShader(program, vertexShader);
      gl.attachShader(program, fragmentShader);
      gl.linkProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        const detail = gl.getProgramInfoLog(program) || "unknown program link error";
        gl.deleteProgram(program);
        throw new Error(detail);
      }

      const vertices = [];
      const face = (normal, a, b, c, d) => {
        for (const point of [a, b, c, a, c, d]) vertices.push(...point, ...normal);
      };
      face([0, 1, 0], [-.5, .5, -.5], [-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5]);
      face([0, 0, 1], [-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]);
      face([0, 0, -1], [.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]);
      face([1, 0, 0], [.5, -.5, .5], [.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5]);
      face([-1, 0, 0], [-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
      const stride = 6 * Float32Array.BYTES_PER_ELEMENT;
      const positionLocation = gl.getAttribLocation(program, "aPosition");
      const normalLocation = gl.getAttribLocation(program, "aNormal");
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(normalLocation);
      gl.vertexAttribPointer(normalLocation, 3, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT);
      const uniformNames = ["uTime", "uAspect", "uSubBass", "uBass", "uLowMid", "uMid",
        "uHighMid", "uSmoothness", "uDensity", "uEnergy", "uTransient", "uRipple", "uGridSize",
        "uPresence", "uBrilliance", "uAir", "uWarmth", "uBrightness", "uSharpness",
        "uBaseColor1", "uBaseColor2", "uFogColor", "uCoolCore", "uCoolEdge",
        "uWarmCore", "uWarmEdge", "uRippleColor", "uGlowIntensity"];
      const uniforms = Object.fromEntries(uniformNames.map((name) => [name, gl.getUniformLocation(program, name)]));
      // The upstream scene renders audio-triggered meteors as instanced blocks
      // with short-lived trail particles. This compact point renderer keeps the
      // same falling/impact behavior without adding another canvas or UI layer.
      const meteorVertexSource = `#version 300 es
        precision highp float;
        in vec4 aMeteor;
        uniform float uTime;
        uniform float uAspect;
        out float vAlpha;
        void main() {
          vec3 world = aMeteor.xyz;
          float rotation = uTime * 0.15;
          float cs = cos(rotation);
          float sn = sin(rotation);
          world.xz = vec2(cs * world.x + sn * world.z, -sn * world.x + cs * world.z);
          const vec3 eye = vec3(-26.0, 48.0, 92.0);
          const vec3 target = vec3(0.0, 6.0, 0.0);
          vec3 forward = normalize(target - eye);
          vec3 right = normalize(cross(forward, vec3(0.0, 1.0, 0.0)));
          vec3 cameraUp = cross(right, forward);
          vec3 relative = world - eye;
          vec3 view = vec3(dot(relative, right), dot(relative, cameraUp), -dot(relative, forward));
          const float nearPlane = 0.1;
          const float farPlane = 300.0;
          const float focal = 2.41421356237;
          gl_Position = vec4(
            view.x * focal / uAspect,
            view.y * focal,
            ((farPlane + nearPlane) / (nearPlane - farPlane)) * view.z +
              ((2.0 * farPlane * nearPlane) / (nearPlane - farPlane)),
            -view.z
          );
          vAlpha = aMeteor.w;
          gl_PointSize = 2.4 + aMeteor.w * 5.8;
        }
      `;
      const meteorFragmentSource = `#version 300 es
        precision highp float;
        uniform vec3 uColor;
        in float vAlpha;
        out vec4 outColor;
        void main() {
          vec2 centered = gl_PointCoord - vec2(0.5);
          float core = 1.0 - smoothstep(0.08, 0.52, length(centered));
          if (core <= 0.0) discard;
          outColor = vec4(uColor * (0.72 + core * 0.38), core * vAlpha);
        }
      `;
      const meteorVertexShader = compile(gl.VERTEX_SHADER, meteorVertexSource);
      const meteorFragmentShader = compile(gl.FRAGMENT_SHADER, meteorFragmentSource);
      const meteorProgram = gl.createProgram();
      gl.attachShader(meteorProgram, meteorVertexShader);
      gl.attachShader(meteorProgram, meteorFragmentShader);
      gl.linkProgram(meteorProgram);
      gl.deleteShader(meteorVertexShader);
      gl.deleteShader(meteorFragmentShader);
      if (!gl.getProgramParameter(meteorProgram, gl.LINK_STATUS)) {
        const detail = gl.getProgramInfoLog(meteorProgram) || "unknown meteor shader link error";
        gl.deleteProgram(meteorProgram);
        throw new Error(detail);
      }
      const meteorBuffer = gl.createBuffer();
      const meteorLocation = gl.getAttribLocation(meteorProgram, "aMeteor");
      const meteorUniforms = {
        time: gl.getUniformLocation(meteorProgram, "uTime"),
        aspect: gl.getUniformLocation(meteorProgram, "uAspect"),
        color: gl.getUniformLocation(meteorProgram, "uColor"),
      };
      // The first palette stays close to the upstream Nocturnal preset. The
      // remaining palettes use the same cool/warm zoning while deliberately
      // avoiding neutral-white highlights on the ground.
      const palettes = [
        {
          name: "Nocturnal",
          base1: [.008, .015, .03], base2: [.025, .04, .075], fog: [.008, .015, .03],
          coolCore: [0, .3, 1], coolEdge: [.58, .16, .95],
          warmCore: [1, .18, .07], warmEdge: [1, .55, 0],
          ripple: [.08, .75, 1], glow: 1,
        },
        {
          name: "Neon Tokyo",
          base1: [.018, .004, .03], base2: [.065, .01, .085], fog: [.018, .004, .03],
          coolCore: [.95, .05, .52], coolEdge: [.48, .07, 1],
          warmCore: [.02, .95, .68], warmEdge: [.04, .4, 1],
          ripple: [.7, .12, 1], glow: 1.12,
        },
        {
          name: "Cyber Forest",
          base1: [.006, .022, .013], base2: [.018, .065, .035], fog: [.006, .022, .013],
          coolCore: [.02, .95, .43], coolEdge: [.01, .42, .24],
          warmCore: [.72, .95, .03], warmEdge: [.95, .38, .02],
          ripple: [.32, 1, .12], glow: 1.08,
        },
        {
          name: "Blue Hour",
          base1: [.025, .07, .14], base2: [.06, .16, .28], fog: [.018, .055, .12],
          coolCore: [.08, .48, .95], coolEdge: [.16, .78, .92],
          warmCore: [.95, .22, .12], warmEdge: [1, .48, .08],
          ripple: [.06, .72, 1], glow: 1.03,
        },
        {
          name: "Wine Signal",
          base1: [.07, .018, .035], base2: [.18, .045, .085], fog: [.055, .014, .03],
          coolCore: [.02, .7, .62], coolEdge: [.08, .42, .78],
          warmCore: [.9, .08, .26], warmEdge: [1, .32, .1],
          ripple: [.06, .78, .7], glow: 1.06,
        },
        {
          name: "Solar Flare",
          base1: [.055, .012, .003], base2: [.16, .035, .006], fog: [.045, .008, .002],
          coolCore: [.95, .08, .025], coolEdge: [1, .25, .015],
          warmCore: [1, .62, .01], warmEdge: [.94, .12, .01],
          ripple: [1, .34, .01], glow: 1.16,
        },
        {
          name: "Arctic Pulse",
          base1: [.002, .018, .055], base2: [.006, .075, .18], fog: [.002, .014, .045],
          coolCore: [.01, .82, 1], coolEdge: [.04, .34, 1],
          warmCore: [.35, .12, 1], warmEdge: [.82, .08, 1],
          ripple: [.02, .95, 1], glow: 1.13,
        },
        {
          name: "Ultraviolet",
          base1: [.025, .003, .075], base2: [.095, .01, .2], fog: [.018, .002, .055],
          coolCore: [.25, .06, 1], coolEdge: [.72, .025, 1],
          warmCore: [1, .025, .58], warmEdge: [1, .16, .22],
          ripple: [.62, .04, 1], glow: 1.15,
        },
        {
          name: "Emerald Lagoon",
          base1: [.001, .035, .032], base2: [.004, .12, .1], fog: [.001, .026, .025],
          coolCore: [0, .82, .72], coolEdge: [.01, .38, .95],
          warmCore: [.05, 1, .28], warmEdge: [.62, .96, .01],
          ripple: [0, 1, .72], glow: 1.12,
        },
        {
          name: "Rose Circuit",
          base1: [.055, .004, .035], base2: [.16, .008, .1], fog: [.04, .002, .026],
          coolCore: [.86, .025, .78], coolEdge: [.35, .04, 1],
          warmCore: [1, .08, .34], warmEdge: [1, .38, .08],
          ripple: [1, .04, .62], glow: 1.14,
        },
      ];
      const configuredInterval = Number(config?.paletteIntervalSeconds);
      const paletteIntervalSeconds = Number.isFinite(configuredInterval)
        ? Math.max(5, Math.min(300, configuredInterval))
        : 5;
      const paletteMode = config?.paletteMode === "rotate" ? "rotate" : "fixed";
      let activePaletteName = palettes[0].name;
      const mixColor = (from, to, amount) => from.map((value, index) => mix(value, to[index], amount));
      const paletteAt = (time) => {
        if (paletteMode !== "rotate") return palettes[0];
        const position = time / paletteIntervalSeconds;
        const slot = Math.floor(position);
        const current = palettes[((slot % palettes.length) + palettes.length) % palettes.length];
        const next = palettes[(slot + 1) % palettes.length];
        const phase = position - slot;
        const transition = clamp((phase - .62) / .38);
        const blendAmount = transition * transition * (3 - 2 * transition);
        activePaletteName = blendAmount < .5 ? current.name : next.name;
        return {
          base1: mixColor(current.base1, next.base1, blendAmount),
          base2: mixColor(current.base2, next.base2, blendAmount),
          fog: mixColor(current.fog, next.fog, blendAmount),
          coolCore: mixColor(current.coolCore, next.coolCore, blendAmount),
          coolEdge: mixColor(current.coolEdge, next.coolEdge, blendAmount),
          warmCore: mixColor(current.warmCore, next.warmCore, blendAmount),
          warmEdge: mixColor(current.warmEdge, next.warmEdge, blendAmount),
          ripple: mixColor(current.ripple, next.ripple, blendAmount),
          glow: mix(current.glow, next.glow, blendAmount),
        };
      };
      const average = (from, to) => {
        let total = 0;
        for (let index = from; index < to; index += 1) total += smoothBands[index];
        return total / Math.max(1, to - from);
      };
      let lastRippleAt = -100;
      let rippleX = 0;
      let rippleZ = 0;
      let rippleStrength = 0;
      // Source parity: up to 20 falling meteors and roughly 200 visible trail
      // samples. High-frequency spectral flux triggers a meteor; impact starts
      // the same expanding terrain ripple used by kick events.
      const maxMeteors = 20;
      const trailSamples = 10;
      const meteorStates = Array.from({ length: maxMeteors }, () => ({
        active: false, x: 0, y: -100, z: 0, speed: 0, strength: 0,
      }));
      const meteorVertices = new Float32Array(maxMeteors * trailSamples * 4);
      let meteorIndex = 0;
      let meteorSpawnCount = 0;
      let meteorImpactCount = 0;
      let lastMeteorAt = -100;
      let previousMeteorEnergy = 0;
      let lastEffectsAt = Date.now();
      const addMeteor = (time, strength, seed) => {
        const angle = hash(seed, 41) * Math.PI * 2;
        const distance = hash(seed, 43) * 25;
        const meteor = meteorStates[meteorIndex];
        meteor.active = true;
        meteor.x = Math.cos(angle) * distance;
        meteor.z = Math.sin(angle) * distance;
        meteor.y = 30 + hash(seed, 47) * 10;
        meteor.speed = 21 + hash(seed, 53) * 8 + clamp(strength) * 9;
        meteor.strength = Math.max(.45, strength);
        meteorIndex = (meteorIndex + 1) % maxMeteors;
        meteorSpawnCount += 1;
        lastMeteorAt = time;
      };
      const updateMeteors = (time, now, brilliance, air) => {
        const delta = Math.min(.08, Math.max(0, (now - lastEffectsAt) / 1000));
        lastEffectsAt = now;
        const meteorEnergy = brilliance * .62 + air * .38;
        const spectralFlux = Math.max(0, meteorEnergy - previousMeteorEnergy);
        previousMeteorEnergy = mix(previousMeteorEnergy, meteorEnergy, .42);
        // The upstream default cooldown is 241 frames, approximately 4 s.
        if (audio.playing && time - lastMeteorAt > 4.016 &&
          ((spectralFlux > .008 && meteorEnergy > .045) || (meteorSpawnCount === 0 && time > 1.2))) {
          addMeteor(time, Math.min(1.4, .48 + meteorEnergy * 2.2), now);
        }
        let pointCount = 0;
        for (const meteor of meteorStates) {
          if (!meteor.active) continue;
          meteor.y -= meteor.speed * delta;
          if (meteor.y <= 0) {
            meteor.active = false;
            meteorImpactCount += 1;
            lastRippleAt = time;
            rippleX = meteor.x;
            rippleZ = meteor.z;
            rippleStrength = Math.min(1.2, meteor.strength);
            continue;
          }
          for (let trail = 0; trail < trailSamples; trail += 1) {
            const offset = pointCount * 4;
            const fade = 1 - trail / trailSamples;
            meteorVertices[offset] = meteor.x;
            meteorVertices[offset + 1] = meteor.y + trail * 1.22;
            meteorVertices[offset + 2] = meteor.z;
            meteorVertices[offset + 3] = fade * fade;
            pointCount += 1;
          }
        }
        return pointCount;
      };
      // 96 is the upstream project's supported minimum terrain density and
      // keeps the Codex background responsive while retaining its fine grid.
      const gridSize = 96;
      const startedAt = Date.now();
      gl.useProgram(program);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.CULL_FACE);
      return {
        draw(width, height, now) {
          const time = (now - startedAt) / 1000;
          const palette = paletteAt(time);
          if (audio.beat && time - lastRippleAt > .18) {
            lastRippleAt = time;
            rippleX = (hash(now, 23) - .5) * 40;
            rippleZ = (hash(now, 29) - .5) * 40;
            rippleStrength = .65 + clamp(audio.bass) * 1.5;
          }
          const punch = audio.transient;
          const subBass = clamp(average(0, 4) * 1.38 + punch * .38);
          const bass = clamp(average(4, 10) * 1.3 + punch * .28);
          const lowMid = clamp(average(10, 18) * 1.08 + punch * .08);
          const mid = clamp(average(18, 32));
          const highMid = clamp(average(32, 44));
          const presence = clamp(average(44, 52));
          const brilliance = clamp(average(52, 59));
          const air = clamp(average(59, 64));
          const total = subBass + bass + lowMid + mid + presence + brilliance + air;
          const warmth = clamp((subBass + bass + lowMid + mid) / Math.max(.001, total));
          const brightness = clamp((presence + brilliance + air) / Math.max(.001, total));
          const energy = clamp(audio.rms * .45 + audio.mid * .25 + audio.bass * .2 + punch * .55);
          const meteorPointCount = updateMeteors(time, now, brilliance, air);
          gl.useProgram(program);
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
          gl.enableVertexAttribArray(positionLocation);
          gl.vertexAttribPointer(positionLocation, 3, gl.FLOAT, false, stride, 0);
          gl.enableVertexAttribArray(normalLocation);
          gl.vertexAttribPointer(normalLocation, 3, gl.FLOAT, false, stride, 3 * Float32Array.BYTES_PER_ELEMENT);
          gl.uniform1f(uniforms.uTime, time);
          gl.uniform1f(uniforms.uAspect, Math.max(.1, width / Math.max(1, height)));
          gl.uniform1f(uniforms.uSubBass, subBass);
          gl.uniform1f(uniforms.uBass, bass);
          gl.uniform1f(uniforms.uLowMid, lowMid);
          gl.uniform1f(uniforms.uMid, mid);
          gl.uniform1f(uniforms.uHighMid, highMid);
          gl.uniform1f(uniforms.uSmoothness, .56);
          gl.uniform1f(uniforms.uDensity, .52);
          gl.uniform1f(uniforms.uEnergy, energy);
          gl.uniform1f(uniforms.uTransient, punch);
          gl.uniform4f(uniforms.uRipple, rippleX, rippleZ, lastRippleAt, rippleStrength);
          gl.uniform1i(uniforms.uGridSize, gridSize);
          gl.uniform1f(uniforms.uPresence, presence);
          gl.uniform1f(uniforms.uBrilliance, brilliance);
          gl.uniform1f(uniforms.uAir, air);
          gl.uniform1f(uniforms.uWarmth, warmth);
          gl.uniform1f(uniforms.uBrightness, brightness);
          gl.uniform1f(uniforms.uSharpness, clamp(highMid * .6 + presence * .4));
          gl.uniform3fv(uniforms.uBaseColor1, palette.base1);
          gl.uniform3fv(uniforms.uBaseColor2, palette.base2);
          gl.uniform3fv(uniforms.uFogColor, palette.fog);
          gl.uniform3fv(uniforms.uCoolCore, palette.coolCore);
          gl.uniform3fv(uniforms.uCoolEdge, palette.coolEdge);
          gl.uniform3fv(uniforms.uWarmCore, palette.warmCore);
          gl.uniform3fv(uniforms.uWarmEdge, palette.warmEdge);
          gl.uniform3fv(uniforms.uRippleColor, palette.ripple);
          gl.uniform1f(uniforms.uGlowIntensity, palette.glow);
          gl.clearColor(palette.fog[0], palette.fog[1], palette.fog[2], 1);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.drawArraysInstanced(gl.TRIANGLES, 0, vertices.length / 6, gridSize * gridSize);
          if (meteorPointCount > 0) {
            const meteorColor = mixColor(palette.warmCore, palette.ripple, .28);
            gl.useProgram(meteorProgram);
            gl.bindBuffer(gl.ARRAY_BUFFER, meteorBuffer);
            gl.bufferData(gl.ARRAY_BUFFER, meteorVertices.subarray(0, meteorPointCount * 4), gl.DYNAMIC_DRAW);
            gl.enableVertexAttribArray(meteorLocation);
            gl.vertexAttribPointer(meteorLocation, 4, gl.FLOAT, false, 4 * Float32Array.BYTES_PER_ELEMENT, 0);
            gl.uniform1f(meteorUniforms.time, time);
            gl.uniform1f(meteorUniforms.aspect, Math.max(.1, width / Math.max(1, height)));
            gl.uniform3fv(meteorUniforms.color, meteorColor);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
            gl.depthMask(false);
            gl.drawArrays(gl.POINTS, 0, meteorPointCount);
            gl.depthMask(true);
            gl.disable(gl.BLEND);
          }
        },
        getStats() {
          return {
            paletteMode,
            paletteIntervalSeconds,
            paletteName: activePaletteName,
            paletteCount: palettes.length,
            meteorSpawnCount,
            meteorImpactCount,
            activeMeteors: meteorStates.filter((meteor) => meteor.active).length,
          };
        },
        destroy() {
          gl.deleteBuffer(buffer);
          gl.deleteBuffer(meteorBuffer);
          gl.deleteProgram(program);
          gl.deleteProgram(meteorProgram);
        },
      };
    };
    let sonicRenderer = null;
    if (gl) {
      try { sonicRenderer = createSonicRenderer(); } catch {
        canvas.remove?.();
        return noop;
      }
    }

    const resize = () => {
      const width = Math.max(1, runtimeWindow.innerWidth || host.clientWidth || 1280);
      const height = Math.max(1, runtimeWindow.innerHeight || host.clientHeight || 720);
      const ratio = reducedMotion ? .4 : .46;
      const targetWidth = Math.round(width * ratio);
      const targetHeight = Math.round(height * ratio);
      if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
        canvas.width = targetWidth;
        canvas.height = targetHeight;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      if (context) context.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (gl) gl.viewport(0, 0, targetWidth, targetHeight);
      return { width, height, ratio };
    };

    const idleBand = (index, now) => {
      const slow = Math.sin(now * .00042 + index * .38) * .5 + .5;
      const pulse = Math.sin(now * .0011 + index * .13) * .5 + .5;
      return .025 + slow * .035 + pulse * .018;
    };

    const updateAudio = (now) => {
      const stale = now - audio.receivedAt > 1200;
      audio.connected = audio.connected && !stale;
      for (let index = 0; index < smoothBands.length; index += 1) {
        const idle = idleBand(index, now);
        const source = audio.connected
          ? Math.max(idle * .5, bands[index] * sensitivity)
          : idle;
        // Fast attack keeps kick drums and transients tight. The gentler release
        // avoids flicker without making the terrain feel a beat behind.
        const rate = source > smoothBands[index] ? .68 : .24;
        smoothBands[index] += (source - smoothBands[index]) * rate;
      }
      // Preserve sudden loudness changes that would otherwise disappear inside
      // the 64-band averages: immediate attack, then a short natural release.
      audio.transient *= audio.connected ? .86 : .78;
      if (audio.transient < .002) audio.transient = 0;
      if (!audio.connected) {
        audio.bass = smoothBands.slice(0, 12).reduce((sum, value) => sum + value, 0) / 12;
        audio.mid = smoothBands.slice(12, 38).reduce((sum, value) => sum + value, 0) / 26;
        audio.treble = smoothBands.slice(38).reduce((sum, value) => sum + value, 0) / 26;
        audio.rms = (audio.bass + audio.mid + audio.treble) / 3;
      }
    };

    const applyAudioPayload = (payload, fromExternal = false) => {
      if (payload?.service !== "codex-dream-skin-audio" || !Array.isArray(payload.bands)) {
        return false;
      }
      for (let index = 0; index < bands.length; index += 1) {
        bands[index] = clamp(payload.bands[index], 0, 1.5);
      }
      const nextBass = clamp(payload.bass, 0, 1.5) * sensitivity;
      const nextMid = clamp(payload.mid, 0, 1.5) * sensitivity;
      const nextTreble = clamp(payload.treble, 0, 1.5) * sensitivity;
      const nextRms = clamp(payload.rms, 0, 1.5) * sensitivity;
      const loudnessJump = Math.max(0, nextBass - audio.bass, nextRms - audio.rms);
      const transient = Math.max(
        payload.beat ? .78 + nextBass * .35 : 0,
        loudnessJump * 5.2,
      );
      audio.transient = Math.max(audio.transient, clamp(transient, 0, 1.35));
      audio.bass = nextBass;
      audio.mid = nextMid;
      audio.treble = nextTreble;
      audio.rms = nextRms;
      audio.beat = Boolean(payload.beat);
      audio.playing = Boolean(payload.playing);
      audio.connected = payload.capture === "live";
      audio.receivedAt = Date.now();
      audioFrameCount += 1;
      if (fromExternal) externalAudio = true;
      return true;
    };

    const pollAudio = async () => {
      if (destroyed || !runtimeWindow.fetch) return;
      if (externalAudio && Date.now() - audio.receivedAt < 1200) return;
      let timeout = null;
      let controller = null;
      try {
        controller = typeof AbortController === "function" ? new AbortController() : null;
        if (controller) timeout = setTimeout(() => controller.abort(), 700);
        const response = await runtimeWindow.fetch(`${endpoint}/spectrum`, {
          cache: "no-store",
          mode: "cors",
          signal: controller?.signal,
        });
        if (!response.ok) throw new Error(`audio bridge ${response.status}`);
        const payload = await response.json();
        if (!applyAudioPayload(payload)) throw new Error("unexpected audio bridge response");
      } catch {
        if (Date.now() - audio.receivedAt > 1200) audio.connected = false;
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    };

    const background = (width, height, colors) => {
      const gradient = context.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, colors[0]);
      gradient.addColorStop(.5, colors[1]);
      gradient.addColorStop(1, colors[2]);
      context.fillStyle = gradient;
      context.fillRect(0, 0, width, height);
      const halo = context.createRadialGradient(width * .52, height * .34, 0, width * .52, height * .34, width * .62);
      halo.addColorStop(0, colors[3]);
      halo.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = halo;
      context.fillRect(0, 0, width, height);
    };

    const drawStreaks = (width, height, now, energy, violet = false) => {
      const centerX = width * .52;
      const centerY = height * .31;
      context.save();
      context.globalCompositeOperation = "lighter";
      for (const streak of streaks) {
        streak.depth += streak.speed * (.002 + energy * .0045);
        if (streak.depth > 1) streak.depth -= 1;
        const radius = streak.depth ** 2.25 * Math.max(width, height) * .72;
        const length = 2 + streak.depth * streak.depth * (26 + energy * 65);
        const cosine = Math.cos(streak.angle);
        const sine = Math.sin(streak.angle) * .62;
        const x = centerX + cosine * radius;
        const y = centerY + sine * radius;
        context.strokeStyle = violet
          ? `rgba(202,105,255,${.05 + streak.depth * .22})`
          : `rgba(114,225,255,${.035 + streak.depth * .17})`;
        context.lineWidth = .5 + streak.depth * 1.2;
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x + cosine * length, y + sine * length);
        context.stroke();
      }
      context.restore();
    };

    const spawnSonicEffects = (width, height, now) => {
      if (audio.beat && now - lastBeat > 190) {
        lastBeat = now;
        ripples.push({ born: now, x: width * (.37 + hash(now, 1) * .3), y: height * .68 });
        if (audio.treble > .18 && meteors.length < 7) {
          meteors.push({
            born: now,
            x: width * (.2 + hash(now, 2) * .65),
            y: height * (.08 + hash(now, 3) * .2),
            speed: .12 + audio.treble * .28,
          });
        }
      }
      while (ripples.length && now - ripples[0].born > 1800) ripples.shift();
      while (meteors.length && now - meteors[0].born > 1500) meteors.shift();
    };

    const drawSonicTopography = (width, height, now) => {
      if (sonicRenderer) {
        sonicRenderer.draw(width, height, now);
        return;
      }
      background(width, height, ["#03070b", "#07121a", "#020408", "rgba(0,171,214,.2)"]);
      const energy = clamp(audio.bass * .65 + audio.mid * .55 + audio.treble * .35, 0, 1.4);
      drawStreaks(width, height, now, energy, false);
      spawnSonicEffects(width, height, now);

      const horizon = height * .25;
      const floor = height * 1.03;
      const centerX = width * .52;
      const rows = width < 900 ? 9 : 12;
      const columns = width < 900 ? 16 : 20;
      const points = [];
      for (let row = 0; row <= rows; row += 1) {
        const depth = row / rows;
        const y = horizon + depth ** 1.58 * (floor - horizon);
        const halfWidth = width * (.055 + depth * .7);
        const rowPoints = [];
        for (let column = 0; column <= columns; column += 1) {
          const nx = column / columns;
          const x = centerX + (nx - .5) * halfWidth * 2;
          const bandIndex = Math.min(63, Math.max(0, Math.floor(nx * 63)));
          const radial = Math.max(0, 1 - Math.abs(nx - .5) * 1.55);
          const wave = (Math.sin(column * .34 + row * .28 - now * .00078) +
            Math.cos(column * .13 - row * .41 + now * .00053)) * .5;
          const grain = hash(column, row, 17) - .5;
          const response = smoothBands[bandIndex] * (.62 + radial * .55) + audio.bass * radial * .32;
          const lift = (.025 + response * .72 + wave * .045 + grain * .025) * height * (.18 + depth * .38);
          rowPoints.push({ x, groundY: y, y: y - Math.max(0, lift), sound: response, depth });
        }
        points.push(rowPoints);
      }

      context.save();
      context.globalCompositeOperation = "lighter";
      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const a = points[row][column];
          const b = points[row][column + 1];
          const c = points[row + 1][column + 1];
          const d = points[row + 1][column];
          const sound = (a.sound + b.sound + c.sound + d.sound) * .25;
          const hue = 188 + sound * 88 + hash(column, row, 20) * 18;
          const alpha = .055 + d.depth * .14 + sound * .18;
          context.fillStyle = `hsla(${hue},88%,${43 + sound * 28}%,${alpha})`;
          context.beginPath();
          context.moveTo(a.x, a.y);
          context.lineTo(b.x, b.y);
          context.lineTo(c.x, c.y);
          context.lineTo(d.x, d.y);
          context.closePath();
          context.fill();
          if ((column + row) % 2 === 0) {
            context.strokeStyle = `hsla(${hue},94%,${55 + sound * 30}%,${.08 + d.depth * .18 + sound * .23})`;
            context.lineWidth = .45 + sound * .6;
            context.stroke();
          }
          if (d.depth > .2 && sound > .1) {
            context.strokeStyle = `hsla(${hue + 22},100%,72%,${.035 + sound * .18})`;
            context.beginPath();
            context.moveTo(d.x, d.groundY);
            context.lineTo(d.x, d.y);
            context.stroke();
          }
        }
      }
      context.restore();

      context.save();
      context.globalCompositeOperation = "lighter";
      for (const ripple of ripples) {
        const age = (now - ripple.born) / 1800;
        context.strokeStyle = `rgba(118,234,255,${(1 - age) * .5})`;
        context.lineWidth = 1.2 + (1 - age) * 1.8;
        context.beginPath();
        context.ellipse(ripple.x, ripple.y, 18 + age * width * .34, 5 + age * height * .11, 0, 0, Math.PI * 2);
        context.stroke();
      }
      for (const meteor of meteors) {
        const age = (now - meteor.born) / 1500;
        const x = meteor.x - age * width * meteor.speed;
        const y = meteor.y + age * height * meteor.speed * .58;
        const trail = 58 + audio.treble * 120;
        const gradient = context.createLinearGradient(x, y, x + trail, y - trail * .35);
        gradient.addColorStop(0, `rgba(205,250,255,${1 - age})`);
        gradient.addColorStop(1, "rgba(80,196,255,0)");
        context.strokeStyle = gradient;
        context.lineWidth = 1.2 + (1 - age) * 2.4;
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x + trail, y - trail * .35);
        context.stroke();
      }
      context.restore();

      const veil = context.createLinearGradient(0, height * .52, 0, height);
      veil.addColorStop(0, "rgba(1,5,9,0)");
      veil.addColorStop(1, "rgba(1,4,7,.62)");
      context.fillStyle = veil;
      context.fillRect(0, height * .52, width, height * .48);
    };

    const render = (timestamp) => {
      frameHandle = null;
      if (destroyed || !active) return;
      if (timestamp + .75 < nextFrameAt) {
        frameHandle = scheduleTimeout(() => render(frameClock()), Math.max(1, nextFrameAt - timestamp));
        return;
      }
      const { width, height } = resize();
      updateAudio(Date.now());
      drawSonicTopography(width, height, Date.now());
      frameCount += 1;
      fpsWindowFrames += 1;
      lastDrawAt = Date.now();
      const fpsElapsed = lastDrawAt - fpsWindowStartedAt;
      if (fpsElapsed >= 1000) {
        measuredFps = fpsWindowFrames * 1000 / fpsElapsed;
        fpsWindowFrames = 0;
        fpsWindowStartedAt = lastDrawAt;
      }
      nextFrameAt += frameInterval;
      if (nextFrameAt < timestamp - frameInterval) nextFrameAt = timestamp + frameInterval;
      frameHandle = scheduleTimeout(
        () => render(frameClock()),
        Math.max(1, nextFrameAt - frameClock()),
      );
    };

    const start = () => {
      if (destroyed || !active || frameHandle !== null) return;
      nextFrameAt = frameClock();
      frameHandle = scheduleTimeout(() => render(frameClock()), 0);
    };
    const stop = () => {
      if (frameHandle !== null) cancelTimeout(frameHandle);
      frameHandle = null;
      nextFrameAt = 0;
    };
    const onVisibility = () => {
      if (runtimeDocument.hidden) stop();
      else start();
    };
    runtimeWindow.addEventListener?.("resize", resize, { passive: true });
    runtimeDocument.addEventListener?.("visibilitychange", onVisibility);
    pollAudio();
    pollTimer = setInterval(pollAudio, 150);
    start();

    return {
      attach(nextHost) {
        if (!destroyed && nextHost?.appendChild && canvas.parentElement !== nextHost) nextHost.appendChild(canvas);
      },
      setActive(value) {
        active = Boolean(value);
        if (active) start();
        else stop();
      },
      pushAudio(payload) {
        return !destroyed && applyAudioPayload(payload, true);
      },
      getStats() {
        return {
          kind,
          renderer: sonicRenderer ? "webgl2-instanced" : "canvas-2d",
          active,
          destroyed,
          documentHidden: Boolean(runtimeDocument.hidden),
          connected: audio.connected,
          externalAudio,
          playing: audio.playing,
          bass: audio.bass,
          mid: audio.mid,
          treble: audio.treble,
          rms: audio.rms,
          transient: audio.transient,
          audioAgeMs: audio.receivedAt ? Math.max(0, Date.now() - audio.receivedAt) : null,
          audioFrameCount,
          frameCount,
          measuredFps,
          lastDrawAt,
          maxFps,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          ...(sonicRenderer?.getStats?.() || {}),
        };
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        active = false;
        stop();
        if (pollTimer) clearInterval(pollTimer);
        runtimeWindow.removeEventListener?.("resize", resize);
        runtimeDocument.removeEventListener?.("visibilitychange", onVisibility);
        sonicRenderer?.destroy?.();
        sonicRenderer = null;
        canvas.remove?.();
      },
    };
  },
  });
  if (typeof globalThis === "object") globalThis.__CODEX_DREAM_SKIN_VISUALIZER_RUNTIME__ = runtime;
  return runtime;
})()
