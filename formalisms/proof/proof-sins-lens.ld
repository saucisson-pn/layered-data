// ---- proof sins lens (item 53, original #289): the DELIBERATELY
//      faulty display, committed as the proof of the explicit
//      verdicts (item 51): a shape the drawing vocabulary does not
//      know (the blob on the plate), a label field no bulb carries
//      (the nickname). The chain stays total: nothing crashes, the
//      verdicts state every sin - the proof corpus carries them so
//      the verdict channel has a committed, living witness.
layer proof-sins-lens refines @proof-scheme
  extend specification
    extend bulb_type
      extend display
        shape = "circle"
        label = "nickname"
        fill = "#ffffff"
        stroke = "#455555"
    extend plate_type
      extend display
        shape = "blob"
        fill = "#455555"
    extend wire_type
      extend display
        shape = "line"
        arrow = "plain"
        stroke = "#455555"
