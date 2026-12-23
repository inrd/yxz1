;; Naive (aliasing) sawtooth oscillator. Parameter 0 is the frequency in Hz.
(module
  (memory (export "memory") 1)

  (global $sampleRate (mut f64) (f64.const 48000))
  (global $frequency (mut f64) (f64.const 220))
  ;; In turns, from 0 to 1.
  (global $phase (mut f64) (f64.const 0))

  (func (export "init") (param $rate f64) (result i32)
    (global.set $sampleRate (local.get $rate))
    (global.set $frequency (f64.const 220))
    (global.set $phase (f64.const 0))
    (i32.const 0))

  (func (export "setParam") (param $id i32) (param $value f64)
    (if (i32.eqz (local.get $id))
      (then (global.set $frequency (local.get $value)))))

  (func (export "setTransport") (param $tempo f64) (param $beats f64) (param $isPlaying i32))

  (func (export "reset")
    (global.set $phase (f64.const 0)))

  (func (export "process") (param $in i32) (param $out i32) (param $n i32)
    (local $end i32)
    (local $phase f64)
    (local $step f64)
    (local.set $end
      (i32.add (local.get $out) (i32.shl (local.get $n) (i32.const 3))))
    (local.set $phase (global.get $phase))
    (local.set $step (f64.div (global.get $frequency) (global.get $sampleRate)))
    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $out) (local.get $end)))
        (f64.store (local.get $out)
          (f64.mul (f64.const 0.3)
            (f64.sub (local.get $phase) (f64.const 0.5))))
        (local.set $phase (f64.add (local.get $phase) (local.get $step)))
        (local.set $phase
          (f64.sub (local.get $phase) (f64.floor (local.get $phase))))
        (local.set $out (i32.add (local.get $out) (i32.const 8)))
        (br $next)))
    (global.set $phase (local.get $phase))))
