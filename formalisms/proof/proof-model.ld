// ---- proof model (item 53, original #289): three bulbs and a
//      plate, two wires - enough to exercise the whole chain: the
//      dim bulb (the computed circle), the bright bulb (the guarded
//      ellipse), the plate (the path genre), the curved labeled
//      wires. Every field the lens reads is carried: the brightness
//      and the wattage the functions and the labels resolve.
layer proof-model refines @proof-scheme
  extend bulbs
    alpha refines @proof-scheme/specification/bulb_type
      identifier = 1
      wattage = 40
      brightness = 3
    beta refines @proof-scheme/specification/bright_type
      identifier = 2
      wattage = 60
      brightness = 10
    gamma refines @proof-scheme/specification/bright_type
      identifier = 3
      wattage = 25
      brightness = 2
  extend plates
    sigma refines @proof-scheme/specification/plate_type
      identifier = 4
      etch = "cross"
  extend wires
    w1 refines @proof-scheme/specification/wire_type
      identifier = 1
      source = @proof-model/bulbs/alpha
      target = @proof-model/bulbs/beta
    w2 refines @proof-scheme/specification/wire_type
      identifier = 2
      source = @proof-model/bulbs/beta
      target = @proof-model/bulbs/gamma
  tests
    expect bulbs/alpha/brightness = 3
    expect bulbs/beta/brightness = 10
    expect bulbs/gamma/brightness = 2
    expect wires/w1/source = @proof-model/bulbs/alpha
