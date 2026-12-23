/** The patch that the first visit starts with. */
export const initialCode = `const cutoff = createParam(20, 20000, 1000);
const z = createZbuf();

const w = 2 * pi * cutoff / samplerate;
const g = w / (1 + w);

const y = z.read() + g * (in[0] - z.read());
z.write(y);
out[0] = y;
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
