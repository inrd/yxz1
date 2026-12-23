;; Copies the input to the output. Has no parameters and no state.
(module
  (memory (export "memory") 0)

  (func (export "init") (param $rate f64) (result i32)
    (i32.const 0))

  (func (export "setParam") (param $id i32) (param $value f64))

  (func (export "setTransport") (param $tempo f64) (param $beats f64) (param $isPlaying i32))

  (func (export "reset"))

  (func (export "process") (param $in i32) (param $out i32) (param $n i32)
    (memory.copy
      (local.get $out)
      (local.get $in)
      (i32.shl (local.get $n) (i32.const 3)))))
