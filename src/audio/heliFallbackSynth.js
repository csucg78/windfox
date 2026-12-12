/**
 * Procedural 9-source Bell 222A cabin-bed fallback synthesizer.
 * Lazily loaded and instantiated ONLY if `cockpit_interior_loop.flac` fails to decode.
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function buildFallbackCabinBed(ctx, buses, { brownBuffer }, nodes) {
  const now = ctx.currentTime;

  const synthCabinBedGain = ctx.createGain();
  synthCabinBedGain.gain.setValueAtTime(1.0, now);
  synthCabinBedGain.connect(buses.cabinSum);

  const brownSrcRotor = ctx.createBufferSource();
  brownSrcRotor.buffer = brownBuffer;
  brownSrcRotor.loop = true;

  const rotorLPF = ctx.createBiquadFilter();
  rotorLPF.type = 'lowpass';
  rotorLPF.frequency.value = 210;
  rotorLPF.Q.value = 2.2;

  const rotorThumpVca = ctx.createGain();
  rotorThumpVca.gain.setValueAtTime(0.26, now);

  const bladeModGain1 = ctx.createGain();
  bladeModGain1.gain.setValueAtTime(0.18, now);
  const bladeModGain2 = ctx.createGain();
  bladeModGain2.gain.setValueAtTime(0.063, now);

  brownSrcRotor.connect(rotorLPF);
  rotorLPF.connect(rotorThumpVca);
  rotorThumpVca.connect(synthCabinBedGain);

  nodes.bladeLfo1.connect(bladeModGain1);
  nodes.bladeLfo2.connect(bladeModGain2);
  bladeModGain1.connect(rotorThumpVca.gain);
  bladeModGain2.connect(rotorThumpVca.gain);

  const drumOsc = ctx.createOscillator();
  drumOsc.type = 'sine';
  drumOsc.frequency.setValueAtTime(58.6, now);
  const drumVca = ctx.createGain();
  drumVca.gain.setValueAtTime(0.2, now);
  const drumModGain = ctx.createGain();
  drumModGain.gain.setValueAtTime(0.05, now);
  drumOsc.connect(drumVca);
  drumVca.connect(synthCabinBedGain);
  nodes.bladeLfo1.connect(drumModGain);
  drumModGain.connect(drumVca.gain);

  const mode145Osc = ctx.createOscillator();
  mode145Osc.type = 'triangle';
  mode145Osc.frequency.setValueAtTime(145, now);
  const mode179Osc = ctx.createOscillator();
  mode179Osc.type = 'sine';
  mode179Osc.frequency.setValueAtTime(179, now);
  const mode249Osc = ctx.createOscillator();
  mode249Osc.type = 'sine';
  mode249Osc.frequency.setValueAtTime(249, now);
  const modesLPF = ctx.createBiquadFilter();
  modesLPF.type = 'lowpass';
  modesLPF.frequency.value = 380;
  modesLPF.Q.value = 0.8;
  const modesGain = ctx.createGain();
  modesGain.gain.setValueAtTime(0.085, now);
  mode145Osc.connect(modesLPF);
  mode179Osc.connect(modesLPF);
  mode249Osc.connect(modesLPF);
  modesLPF.connect(modesGain);
  modesGain.connect(synthCabinBedGain);

  const gearboxOscA = ctx.createOscillator();
  gearboxOscA.type = 'triangle';
  gearboxOscA.frequency.setValueAtTime(519, now);
  const gearboxOscB = ctx.createOscillator();
  gearboxOscB.type = 'sine';
  gearboxOscB.frequency.setValueAtTime(523, now);
  const gearboxBPF = ctx.createBiquadFilter();
  gearboxBPF.type = 'bandpass';
  gearboxBPF.frequency.value = 520;
  gearboxBPF.Q.value = 3.2;
  const gearboxGain = ctx.createGain();
  gearboxGain.gain.setValueAtTime(0.065, now);
  gearboxOscA.connect(gearboxBPF);
  gearboxOscB.connect(gearboxBPF);
  gearboxBPF.connect(gearboxGain);
  gearboxGain.connect(synthCabinBedGain);

  const invOscA = ctx.createOscillator();
  invOscA.type = 'sine';
  invOscA.frequency.setValueAtTime(2775, now);
  const invOscB = ctx.createOscillator();
  invOscB.type = 'sine';
  invOscB.frequency.setValueAtTime(2783, now);
  const invGain = ctx.createGain();
  invGain.gain.setValueAtTime(0.012, now);
  invOscA.connect(invGain);
  invOscB.connect(invGain);
  invGain.connect(synthCabinBedGain);

  const sources = [
    brownSrcRotor,
    drumOsc,
    mode145Osc,
    mode179Osc,
    mode249Osc,
    gearboxOscA,
    gearboxOscB,
    invOscA,
    invOscB,
  ];
  for (let i = 0; i < sources.length; i++) {
    sources[i].start(now);
  }

  const fbNodes = {
    synthCabinBedGain,
    rotorLPF,
    rotorThumpVca,
    bladeModGain1,
    bladeModGain2,
    drumOsc,
    drumVca,
    drumModGain,
    mode145Osc,
    mode179Osc,
    mode249Osc,
    modesGain,
    gearboxOscA,
    gearboxOscB,
    gearboxBPF,
    gearboxGain,
    invOscA,
    invOscB,
    invGain,
  };

  function updateParams(nowTime, tau, { rpmRatio, rpmEnvelope, collectiveLoad, bladeThumpLoad, diveExcess, unloadAmount, inGroundEffect }) {
    fbNodes.rotorLPF.frequency.setTargetAtTime(
      clamp(
        85 +
          rpmRatio * 125 +
          collectiveLoad * 35 +
          bladeThumpLoad * 115 +
          diveExcess * 35 -
          unloadAmount * 25,
        65,
        460
      ),
      nowTime,
      tau
    );
    fbNodes.rotorLPF.Q.setTargetAtTime(
      clamp(2.2 + bladeThumpLoad * 0.85 - unloadAmount * 0.9, 1.0, 3.6),
      nowTime,
      tau
    );
    const thumpBase =
      (0.24 + collectiveLoad * 0.05 + bladeThumpLoad * 0.09 + (inGroundEffect ? 0.06 : 0)) *
      (1 - unloadAmount * 0.58) *
      rpmEnvelope;
    const thumpMod1 =
      (0.17 + collectiveLoad * 0.06 + bladeThumpLoad * 0.14) *
      (1 - unloadAmount * 0.72) *
      rpmEnvelope;
    fbNodes.rotorThumpVca.gain.setTargetAtTime(thumpBase, nowTime, tau);
    fbNodes.bladeModGain1.gain.setTargetAtTime(thumpMod1, nowTime, tau);
    fbNodes.bladeModGain2.gain.setTargetAtTime(thumpMod1 * 0.35, nowTime, tau);

    fbNodes.drumOsc.frequency.setTargetAtTime(
      Math.max(12, 58.6 * rpmRatio * (1 + unloadAmount * 0.05)),
      nowTime,
      tau
    );
    fbNodes.drumVca.gain.setTargetAtTime(
      (0.2 + (inGroundEffect ? 0.05 : 0) + bladeThumpLoad * 0.05) *
        (1 - unloadAmount * 0.6) *
        rpmEnvelope,
      nowTime,
      tau
    );
    fbNodes.drumModGain.gain.setTargetAtTime(
      (0.05 + bladeThumpLoad * 0.04) * (1 - unloadAmount * 0.7) * rpmEnvelope,
      nowTime,
      tau
    );

    const modePitchScale = 1 + unloadAmount * 0.05;
    fbNodes.mode145Osc.frequency.setTargetAtTime(Math.max(20, 145 * rpmRatio * modePitchScale), nowTime, tau);
    fbNodes.mode179Osc.frequency.setTargetAtTime(Math.max(24, 179 * rpmRatio * modePitchScale), nowTime, tau);
    fbNodes.mode249Osc.frequency.setTargetAtTime(Math.max(30, 249 * rpmRatio * modePitchScale), nowTime, tau);
    fbNodes.modesGain.gain.setTargetAtTime((0.085 + unloadAmount * 0.015) * rpmEnvelope, nowTime, tau);

    const turbineScale = (0.45 + 0.55 * rpmRatio) * (1 + unloadAmount * 0.035);
    fbNodes.gearboxOscA.frequency.setTargetAtTime(519 * turbineScale, nowTime, tau);
    fbNodes.gearboxOscB.frequency.setTargetAtTime(523 * turbineScale, nowTime, tau);
    fbNodes.gearboxBPF.frequency.setTargetAtTime(520 * turbineScale, nowTime, tau);
    fbNodes.gearboxGain.gain.setTargetAtTime(0.065 * rpmEnvelope, nowTime, tau);

    const invScale = (0.52 + 0.48 * rpmRatio) * (1 + unloadAmount * 0.03);
    fbNodes.invOscA.frequency.setTargetAtTime(2775 * invScale, nowTime, tau);
    fbNodes.invOscB.frequency.setTargetAtTime(2783 * invScale, nowTime, tau);
    fbNodes.invGain.gain.setTargetAtTime(0.012 * rpmEnvelope, nowTime, tau);
  }

  return { sources, nodes: fbNodes, updateParams };
}
