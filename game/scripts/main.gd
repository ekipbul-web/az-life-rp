extends Node3D

const CITY_SIZE := 240.0
const BUILDING_COLORS := [
	Color("#d9c5a1"), Color("#b7c3ca"), Color("#c8b8a2"),
	Color("#aeb9a5"), Color("#e0d5c4"), Color("#9aa9b7")
]

var player: CharacterBody3D
var camera: Camera3D
var hud_label: Label
var move_input := Vector2.ZERO

func _ready() -> void:
	_setup_environment()
	_build_city()
	_setup_player()
	_build_hud()
	print("AZ Life RP: world initialized")

func _setup_environment() -> void:
	var world := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_SKY
	var sky := Sky.new()
	var sky_mat := ProceduralSkyMaterial.new()
	sky_mat.sky_top_color = Color("#2874a8")
	sky_mat.sky_horizon_color = Color("#a8d5e8")
	sky_mat.ground_bottom_color = Color("#263b32")
	sky_mat.ground_horizon_color = Color("#8ba59a")
	sky.sky_material = sky_mat
	env.sky = sky
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("#b8c9d8")
	env.ambient_light_energy = 0.7
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	world.environment = env
	add_child(world)

	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-48, -28, 0)
	sun.light_energy = 1.15
	sun.shadow_enabled = true
	add_child(sun)

func _build_city() -> void:
	var ground := MeshInstance3D.new()
	var ground_mesh := PlaneMesh.new()
	ground_mesh.size = Vector2(CITY_SIZE, CITY_SIZE)
	ground.mesh = ground_mesh
	var ground_mat := StandardMaterial3D.new()
	ground_mat.albedo_color = Color("#b6b2a3")
	ground.material_override = ground_mat
	add_child(ground)
	var ground_body := StaticBody3D.new()
	var ground_collision := CollisionShape3D.new()
	var ground_shape := BoxShape3D.new()
	ground_shape.size = Vector3(CITY_SIZE, 0.2, CITY_SIZE)
	ground_collision.shape = ground_shape
	ground_collision.position.y = -0.1
	ground_body.add_child(ground_collision)
	add_child(ground_body)

	_add_box(Vector3(0, 0.025, 0), Vector3(18, 0.05, CITY_SIZE), Color("#34383b"))
	_add_box(Vector3(0, 0.06, 0), Vector3(0.35, 0.04, CITY_SIZE), Color("#e5d6a5"))
	_add_box(Vector3(-12, 0.025, 0), Vector3(5, 0.05, CITY_SIZE), Color("#777a79"))
	_add_box(Vector3(12, 0.025, 0), Vector3(5, 0.05, CITY_SIZE), Color("#777a79"))

	for side in [-1.0, 1.0]:
		for i in range(9):
			var z := -100.0 + float(i) * 25.0
			var width := 9.0 + float((i * 7) % 5)
			var height := 12.0 + float((i * 13) % 38)
			var x: float = float(side) * (19.0 + width * 0.5)
			var color: Color = BUILDING_COLORS[i % BUILDING_COLORS.size()]
			_add_box(Vector3(x, height * 0.5, z), Vector3(width, height, 13), color)
			_add_box(Vector3(x, height + 0.35, z), Vector3(width + 0.25, 0.7, 13.25), color.darkened(0.18))

	# Baku waterfront and three illuminated Flame Towers-inspired landmarks.
	_add_box(Vector3(95, -0.05, 0), Vector3(35, 0.1, CITY_SIZE), Color("#397f9a"))
	for i in range(3):
		var tower := MeshInstance3D.new()
		var mesh := CylinderMesh.new()
		mesh.top_radius = 1.0
		mesh.bottom_radius = 5.0
		mesh.height = 44.0 + float(i % 2) * 8.0
		tower.mesh = mesh
		tower.position = Vector3(55.0 + float(i) * 10.0, mesh.height * 0.5, -18.0 + float(i % 2) * 16.0)
		var mat := StandardMaterial3D.new()
		mat.albedo_color = Color("#d8e0e8")
		mat.emission_enabled = true
		mat.emission = Color("#b65b35")
		mat.emission_energy_multiplier = 0.12
		tower.material_override = mat
		add_child(tower)

func _add_box(pos: Vector3, size: Vector3, color: Color) -> void:
	var node := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = size
	node.mesh = mesh
	node.position = pos
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color
	node.material_override = mat
	add_child(node)

func _setup_player() -> void:
	player = get_node_or_null("Player") as CharacterBody3D
	if player == null:
		player = CharacterBody3D.new()
		player.name = "Player"
		add_child(player)
	player.position = Vector3(0, 1.0, 8.0)
	player.set_script(load("res://scripts/player.gd"))

	var body := MeshInstance3D.new()
	var capsule := CapsuleMesh.new()
	capsule.radius = 0.38
	capsule.height = 1.8
	body.mesh = capsule
	body.position.y = 0.9
	var material := StandardMaterial3D.new()
	material.albedo_color = Color("#1766b0")
	body.material_override = material
	player.add_child(body)

	var collision := CollisionShape3D.new()
	var shape := CapsuleShape3D.new()
	shape.radius = 0.38
	shape.height = 1.8
	collision.shape = shape
	collision.position.y = 0.9
	player.add_child(collision)

	camera = Camera3D.new()
	camera.name = "PlayerCamera"
	camera.position = Vector3(0, 5.0, 9.0)
	camera.current = true
	player.add_child(camera)
	camera.look_at(Vector3(0, 1.0, 0), Vector3.UP)
	camera.make_current()

func _build_hud() -> void:
	var layer := CanvasLayer.new()
	layer.layer = 10
	add_child(layer)

	var root := Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	layer.add_child(root)

	var top := PanelContainer.new()
	top.position = Vector2(18, 16)
	top.custom_minimum_size = Vector2(290, 68)
	root.add_child(top)
	var heading := VBoxContainer.new()
	top.add_child(heading)
	var title := Label.new()
	title.text = "AZ LIFE RP  •  BAKI"
	title.add_theme_font_size_override("font_size", 22)
	heading.add_child(title)
	hud_label = Label.new()
	hud_label.text = "Şəhərə xoş gəlmisən  |  Offline test"
	heading.add_child(hud_label)

	var hint := Label.new()
	hint.text = "HƏRƏKƏT: WASD / EKRAN DÜYMƏLƏRİ"
	hint.anchor_left = 0.5
	hint.anchor_top = 1.0
	hint.anchor_right = 0.5
	hint.anchor_bottom = 1.0
	hint.offset_left = -190
	hint.offset_top = -42
	hint.offset_right = 190
	hint.offset_bottom = -12
	hint.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	root.add_child(hint)

	var controls := HBoxContainer.new()
	controls.anchor_left = 1.0
	controls.anchor_top = 1.0
	controls.anchor_right = 1.0
	controls.anchor_bottom = 1.0
	controls.offset_left = -250
	controls.offset_top = -115
	controls.offset_right = -16
	controls.offset_bottom = -16
	controls.add_theme_constant_override("separation", 8)
	root.add_child(controls)
	_add_move_button(controls, "◀", Vector2.LEFT)
	_add_move_button(controls, "▲", Vector2.UP)
	_add_move_button(controls, "▼", Vector2.DOWN)
	_add_move_button(controls, "▶", Vector2.RIGHT)

func _add_move_button(parent: HBoxContainer, caption: String, direction: Vector2) -> void:
	var button := Button.new()
	button.text = caption
	button.custom_minimum_size = Vector2(52, 68)
	button.add_theme_font_size_override("font_size", 24)
	parent.add_child(button)
	button.button_down.connect(func(): _set_move_direction(direction, true))
	button.button_up.connect(func(): _set_move_direction(direction, false))

func _set_move_direction(direction: Vector2, pressed: bool) -> void:
	if pressed:
		move_input = direction
	else:
		move_input = Vector2.ZERO
	if player and player.has_method("set_mobile_input"):
		player.set_mobile_input(move_input)
