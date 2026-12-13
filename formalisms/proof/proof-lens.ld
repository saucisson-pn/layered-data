// ---- proof lens (item 53, original #289): the display vocabulary of
//      the proof corpus - the FIRST REAL display function of the
//      repository (the radius computed from the node's own
//      brightness), the declared labels (the bulb's wattage, the
//      wire's identifier), the curve on the wires, the path genre on
//      the plate, and the guarded entry: a bright bulb (brightness
//      above five) wears the ellipse, the ordinary bulb keeps the
//      computed circle - the dressing's own first-winning-guard law,
//      committed as data.
layer proof-lens refines @proof-scheme
  extend specification
    extend bulb_type
      extend display
        shape = "circle"
        r = fn(brightness) [[ brightness * 2 + 6 ]]
        label = "wattage"
        fill = "#ffffff"
        stroke = "#455555"
    extend bright_type
      extend display when (brightness > 5)
        shape = "ellipse"
        fill = "#ffffff"
        stroke = "#455555"
    extend plate_type
      extend display
        shape = "path"
        d = "M -18,-12 L 18,12 M 18,-12 L -18,12"
        stroke = "#455555"
    extend wire_type
      extend display
        shape = "line"
        arrow = "plain"
        curve = 12
        label = "identifier"
        stroke = "#455555"
