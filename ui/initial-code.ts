/** The patch that the first visit starts with. */
export const initialCode = `// An echo that bounces between left and right, and gets darker with each repeat.
const time = createParam(50, 1000, 375, { mid: 300 });
const feedback = createParam(0, 0.95, 0.6);
const cutoff = createParam(200, 20000, 3000, { mid: 2000 });
const mix = createParam(0, 1, 0.4);

const left = createDelay(secToSamples(1));
const right = createDelay(secToSamples(1));

fn lowpass(x) {
  const last = createZbuf();
  const y = lerp(last.read(), x, 1 - exp(-hzToRadians(cutoff)));
  last.write(y);
  return y;
}

// Gliding to a new time bends the pitch, as on a tape.
const samples = smooth(msToSamples(time), msToSamples(200));
const l = left.read(samples);
const r = right.read(samples);

// Each side feeds the other. tanh keeps the loop from getting too loud.
left.write(lowpass(tanh((in[0] + in[1]) * 0.5 + r * feedback)));
right.write(lowpass(tanh(l * feedback)));

out[0] = lerp(in[0], l, mix);
out[1] = lerp(in[1], r, mix);
`

/** What the patches that are added later start with: the input as it is. */
export const newPatchCode = `out[0] = in[0];
`

/** What a new lib starts with. */
export const initialLibCode = `// In a patch: const lib = useLib('Name of this');
fn getFactor(hz) => 1 - exp(-hzToRadians(hz));

export fn lowpass(x, hz) {
  const last = createZbuf();
  const y = lerp(last.read(), x, getFactor(hz));
  last.write(y);
  return y;
}
`
