// ---- proof course (item 53, original #289): the bound view of the
//      proof corpus - the model, the lens, the zoom, and the
//      viewpoint's own decisions: the positions (the grid's
//      absolutes, one polar datum hanging from a cited anchor - the
//      chain resolving through the reader) and the FIRST REAL sizes
//      of the repository (node-sizes' own cascade: beta scaled and
//      turned, sigma turned alone - a partial datum, honest on its
//      own). The expect block is the corpus's own witness.
layer proof-course refines @view-scheme
  override model = @proof-model
  override display = @proof-lens
  override zoom = "aplati"
  positions
    alpha refines @positions-grid/specification/position_type
      x = 60
      y = 70
    beta refines @positions-grid/specification/position_type
      x = 240
      y = 70
    gamma refines @positions-grid/specification/position_type
      x = 240
      y = 190
    sigma refines @positions-grid/specification/position_type
      system = "polar"
      relative_to = @proof-course/positions/beta
      r = 110
      theta = 180
  sizes
    beta refines @node-sizes/specification/size_type
      scale = 1.5
      angle = 30
    sigma refines @node-sizes/specification/size_type
      angle = 90
  tests
    expect model = @proof-model
    expect display = @proof-lens
    expect zoom = "aplati"
    expect positions/alpha/x = 60
    expect positions/alpha/y = 70
    expect positions/beta/x = 240
    expect sizes/beta/scale = 1.5
    expect sizes/sigma/angle = 90
