;; Copies the left channel and turns the right one down to a quarter (-12 dB).
;; Has no parameters and no state.
(module
  (memory (export "memory") 0)

  (func (export "init") (param $rate f64) (result i32)
    (i32.const 0))

  (func (export "setParam") (param $id i32) (param $value f64))

  (func (export "setTransport") (param $tempo f64) (param $beats f64) (param $isPlaying i32))

  (func (export "reset"))

  (func (export "process") (param $in i32) (param $out i32) (param $n i32)
    (local $bytes i32)
    (local $end i32)
    (local.set $bytes (i32.shl (local.get $n) (i32.const 3)))
    (memory.copy (local.get $out) (local.get $in) (local.get $bytes))
    ;; The right channel follows the left one in both buffers.
    (local.set $in (i32.add (local.get $in) (local.get $bytes)))
    (local.set $out (i32.add (local.get $out) (local.get $bytes)))
    (local.set $end (i32.add (local.get $out) (local.get $bytes)))
    (block $done
      (loop $next
        (br_if $done (i32.ge_u (local.get $out) (local.get $end)))
        (f64.store (local.get $out)
          (f64.mul (f64.const 0.25) (f64.load (local.get $in))))
        (local.set $in (i32.add (local.get $in) (i32.const 8)))
        (local.set $out (i32.add (local.get $out) (i32.const 8)))
        (br $next)))))
