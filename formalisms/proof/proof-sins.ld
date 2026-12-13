// ---- proof sins (item 53, original #289): the view that commits
//      every drawing sin on purpose - only alpha is positioned (the
//      missing positions stated), the plate's blob is unknown (the
//      vocabulary verdict), the nickname is carried by nobody (the
//      label verdict), and the wires dangle from their unpositioned
//      ends. The committed proof that an invalid drawing produces
//      EXPLICIT verdicts, never a raw domain error in the UI.
layer proof-sins refines @view-scheme
  override model = @proof-model
  override display = @proof-sins-lens
  override zoom = "aplati"
  positions
    alpha refines @positions-grid/specification/position_type
      x = 60
      y = 70
  tests
    expect model = @proof-model
    expect display = @proof-sins-lens
