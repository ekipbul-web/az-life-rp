extends Node3D

const CITY_SIZE := 240.0
const BUILDING_COLORS := [
	Color("#d9c5a1"), Color("#b7c3ca"), Color("#c8b8a2"),
	Color("#aeb9a5"), Color("#e0d5c4"), Color("#9aa9b7")
]

var player: CharacterBody3D
var player_animator: AnimationPlayer
var player_model: Node3D
var player_animation_state := ""
var camera: Camera3D
var hud_label: Label
var move_input := Vector2.ZERO
var auth_user: LineEdit
var auth_pass: LineEdit
var auth_status: Label
var chat_log: RichTextLabel
var chat_entry: LineEdit
var position_send_timer := 0.0
var hud_root: Control
var hud_top: Control
var hud_account: Control
var hud_chat: Control
var hud_controls: Control
var hud_hint: Label
var vehicle_button: Button
var current_vehicle: CharacterBody3D
var nearby_vehicles: Array[CharacterBody3D] = []
var vehicle_speed := 0.0
var vehicle_fuel: Dictionary = {}
var selected_vehicle_index := 0
var vehicle_select_button: Button
var vehicle_info: Label
var refuel_button: Button

func _ready() -> void:
	Network.auth_result.connect(_on_auth_result)
	Network.chat_received.connect(_on_chat_received)
	Network.connection_changed.connect(_on_connection_changed)
	_build_hud()
	_setup_environment()
	_build_city()
	_build_gta_mobile_district()
	_spawn_imported_vehicles()
	_setup_player()
	print("AZ Life RP: world initialized")

func _setup_environment() -> void:
	var world := WorldEnvironment.new()
	var env := Environment.new()
	env.background_mode = Environment.BG_COLOR
	env.background_color = Color("#83b9d5")
	env.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
	env.ambient_light_color = Color("#b8c9d8")
	env.ambient_light_energy = 0.48
	env.tonemap_mode = Environment.TONE_MAPPER_FILMIC
	world.environment = env
	add_child(world)

	var sun := DirectionalLight3D.new()
	sun.rotation_degrees = Vector3(-48, -28, 0)
	sun.light_energy = 0.82
	sun.shadow_enabled = true
	sun.directional_shadow_max_distance = 120.0
	sun.shadow_bias = 0.04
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

func _add_player_part(parent: Node3D, pos: Vector3, dimensions: Vector3, tint: Color, round_part: bool = false) -> void:
	var part := MeshInstance3D.new()
	if round_part:
		var sphere := SphereMesh.new()
		sphere.radius = dimensions.x * 0.5
		sphere.height = dimensions.y
		part.mesh = sphere
	else:
		var mesh := BoxMesh.new()
		mesh.size = dimensions
		part.mesh = mesh
	part.position = pos
	var material := StandardMaterial3D.new()
	material.albedo_color = tint
	material.roughness = 0.82
	part.material_override = material
	parent.add_child(part)

func _load_player_model(path: String) -> bool:
	if not ResourceLoader.exists(path):
		return false
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	var error := document.append_from_file(path, state)
	if error != OK:
		push_error("Personaj GLB yüklənmədi: " + path + " error=" + str(error))
		return false
	var model := document.generate_scene(state)
	if model == null:
		push_error("Personaj səhnəsi yaradıla bilmədi: " + path)
		return false
	player_model = model
	player_model.name = "AverageMan"
	player.add_child(player_model)
	var bounds := _get_mesh_bounds(player_model)
	if bounds.size.length() > 0.001 and bounds.size.y > 0.001:
		var scale_value := 1.78 / bounds.size.y
		player_model.scale = Vector3.ONE * scale_value
		player_model.position = -bounds.get_center() * scale_value
		player_model.position.y += 0.89
	player_animator = _find_animation_player(player_model)
	if player_animator != null:
		var idle_name := _find_animation_name("Idle")
		if idle_name != "":
			player_animator.play(idle_name)
			player_animation_state = "Idle"
		else:
			var first_animation := player_animator.get_animation_list()
			if not first_animation.is_empty():
				player_animator.play(first_animation[0])
	return true

func _find_animation_player(node: Node) -> AnimationPlayer:
	if node is AnimationPlayer:
		return node as AnimationPlayer
	for child in node.get_children():
		var found := _find_animation_player(child)
		if found != null:
			return found
	return null

func _find_animation_name(fragment: String) -> String:
	if player_animator == null:
		return ""
	for animation_name in player_animator.get_animation_list():
		if String(animation_name).to_lower().contains(fragment.to_lower()):
			return String(animation_name)
	return ""

func _update_player_animation() -> void:
	if player_animator == null or not is_instance_valid(player) or is_instance_valid(current_vehicle):
		return
	var horizontal_speed := Vector2(player.velocity.x, player.velocity.z).length()
	var wanted := "Run" if horizontal_speed > 5.2 else ("Walk" if horizontal_speed > 0.25 else "Idle")
	if wanted == player_animation_state:
		return
	var animation_name := _find_animation_name(wanted)
	if animation_name != "":
		player_animator.play(animation_name, 0.18)
		player_animation_state = wanted

func _setup_player() -> void:
	player = get_node_or_null("Player") as CharacterBody3D
	if player == null:
		player = CharacterBody3D.new()
		player.name = "Player"
		add_child(player)
	player.position = Vector3(0, 1.0, 8.0)
	player.set_script(load("res://scripts/player.gd"))

	# Əsas personaj: rig və hazır animasiyaları olan Average Man GLB.
	if not _load_player_model("res://assets/characters/man-average.glb"):
		push_warning("Average Man GLB tapılmadı; müvəqqəti görünüş aktivdir.")
		_add_player_part(player, Vector3(0, 1.05, 0), Vector3(0.62, 0.82, 0.34), Color("#1766b0"))
		_add_player_part(player, Vector3(0, 1.72, 0), Vector3(0.42, 0.46, 0.42), Color("#d5a47c"), true)
		_add_player_part(player, Vector3(-0.43, 1.08, 0), Vector3(0.2, 0.72, 0.22), Color("#d5a47c"))
		_add_player_part(player, Vector3(0.43, 1.08, 0), Vector3(0.2, 0.72, 0.22), Color("#d5a47c"))
		_add_player_part(player, Vector3(-0.17, 0.38, 0), Vector3(0.23, 0.72, 0.25), Color("#202a3a"))
		_add_player_part(player, Vector3(0.17, 0.38, 0), Vector3(0.23, 0.72, 0.25), Color("#202a3a"))

	var collision := CollisionShape3D.new()
	var shape := CapsuleShape3D.new()
	shape.radius = 0.38
	shape.height = 1.8
	collision.shape = shape
	collision.position.y = 0.9
	player.add_child(collision)

	camera = Camera3D.new()
	camera.name = "PlayerCamera"
	camera.position = player.global_position + Vector3(0, 6.0, 11.0)
	add_child(camera)
	camera.look_at(player.global_position + Vector3(0, 1.0, 0), Vector3.UP)
	camera.fov = 68.0
	camera.current = true
	camera.make_current()

func _build_hud() -> void:
	var layer := CanvasLayer.new()
	layer.layer = 10
	add_child(layer)

	var root := Control.new()
	root.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	layer.add_child(root)
	_build_account_ui(root)
	_build_chat_ui(root)
	hud_root = root

	var top := PanelContainer.new()
	top.position = Vector2(18, 16)
	top.custom_minimum_size = Vector2(290, 68)
	root.add_child(top)
	hud_top = top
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
	hud_hint = hint

	var controls := HBoxContainer.new()
	controls.anchor_left = 1.0
	controls.anchor_top = 1.0
	controls.anchor_right = 1.0
	controls.anchor_bottom = 1.0
	controls.offset_left = -250
	controls.offset_top = -115
	controls.offset_right = -16
	controls.offset_bottom = -16
	controls.add_theme_constant_override("separation", 4)
	root.add_child(controls)
	hud_controls = controls
	_add_move_button(controls, "◀", Vector2.LEFT)
	_add_move_button(controls, "▲", Vector2.UP)
	_add_move_button(controls, "▼", Vector2.DOWN)
	_add_move_button(controls, "▶", Vector2.RIGHT)
	vehicle_button = Button.new()
	vehicle_button.text = "Min / Düş"
	vehicle_button.custom_minimum_size = Vector2(88, 58)
	vehicle_button.pressed.connect(_toggle_vehicle)
	controls.add_child(vehicle_button)
	refuel_button = Button.new()
	refuel_button.text = "Yanacaq"
	refuel_button.custom_minimum_size = Vector2(72, 58)
	refuel_button.pressed.connect(_refuel_vehicle)
	controls.add_child(refuel_button)
	vehicle_select_button = Button.new()
	vehicle_select_button.text = "Avto seç"
	vehicle_select_button.custom_minimum_size = Vector2(72, 58)
	vehicle_select_button.pressed.connect(_cycle_vehicle)
	controls.add_child(vehicle_select_button)
	vehicle_info = Label.new()
	vehicle_info.position = Vector2(18, 310)
	vehicle_info.custom_minimum_size = Vector2(220, 70)
	vehicle_info.add_theme_font_size_override("font_size", 18)
	root.add_child(vehicle_info)
	_layout_hud()
	get_viewport().size_changed.connect(_layout_hud)


func _layout_hud() -> void:
	if hud_root == null or not is_instance_valid(hud_root):
		return
	var viewport_size := get_viewport().get_visible_rect().size
	var w := viewport_size.x
	var h := viewport_size.y
	var compact := w < 700.0 or h < 420.0
	var scale_factor := clampf(min(w / 900.0, h / 520.0), 0.72, 1.0) if compact else 1.0
	if is_instance_valid(hud_top):
		hud_top.position = Vector2(14, 12)
		hud_top.custom_minimum_size = Vector2(260, 58) * scale_factor
	if is_instance_valid(hud_account):
		hud_account.position = Vector2(14, 82) * scale_factor
		hud_account.custom_minimum_size = Vector2(260, 188) * scale_factor
	if is_instance_valid(hud_chat):
		hud_chat.position = Vector2(14, h - 116 * scale_factor)
		hud_chat.size = Vector2(min(300.0 * scale_factor, w * 0.42), 104 * scale_factor)
	if is_instance_valid(hud_controls):
		hud_controls.position = Vector2(w - 464 * scale_factor, h - 88 * scale_factor)
		hud_controls.size = Vector2(448 * scale_factor, 68 * scale_factor)
	if is_instance_valid(hud_hint):
		hud_hint.position = Vector2(w * 0.5 - 160 * scale_factor, h - 30 * scale_factor)
		hud_hint.size = Vector2(320 * scale_factor, 22 * scale_factor)
		hud_hint.add_theme_font_size_override("font_size", 10 if compact else 12)

func _add_move_button(parent: HBoxContainer, caption: String, direction: Vector2) -> void:
	var button := Button.new()
	button.text = caption
	button.custom_minimum_size = Vector2(40, 58)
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


func _build_account_ui(root: Control) -> void:
	var panel := PanelContainer.new()
	panel.position = Vector2(18, 98)
	panel.custom_minimum_size = Vector2(285, 205)
	root.add_child(panel)
	hud_account = panel
	var box := VBoxContainer.new()
	panel.add_child(box)
	var title := Label.new()
	title.text = "HESAB / ACCOUNT"
	title.add_theme_font_size_override("font_size", 18)
	box.add_child(title)
	auth_user = LineEdit.new()
	auth_user.placeholder_text = "İstifadəçi adı"
	auth_user.max_length = 24
	box.add_child(auth_user)
	auth_pass = LineEdit.new()
	auth_pass.placeholder_text = "Şifrə (ən azı 8 simvol)"
	auth_pass.secret = true
	auth_pass.max_length = 72
	box.add_child(auth_pass)
	var buttons := HBoxContainer.new()
	box.add_child(buttons)
	var login_button := Button.new()
	login_button.text = "Daxil ol"
	login_button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	login_button.pressed.connect(_on_login_pressed)
	buttons.add_child(login_button)
	var register_button := Button.new()
	register_button.text = "Qeydiyyat"
	register_button.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	register_button.pressed.connect(_on_register_pressed)
	buttons.add_child(register_button)
	auth_status = Label.new()
	auth_status.text = "Onlayn oynamaq üçün hesabına daxil ol."
	auth_status.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	box.add_child(auth_status)

func _build_chat_ui(root: Control) -> void:
	var panel := PanelContainer.new()
	panel.anchor_left = 0.0
	panel.anchor_top = 1.0
	panel.anchor_right = 0.0
	panel.anchor_bottom = 1.0
	panel.offset_left = 16
	panel.offset_top = -190
	panel.offset_right = 300
	panel.offset_bottom = -118
	root.add_child(panel)
	hud_chat = panel
	var box := VBoxContainer.new()
	panel.add_child(box)
	var heading := Label.new()
	heading.text = "ŞƏHƏR ÇATI"
	box.add_child(heading)
	chat_log = RichTextLabel.new()
	chat_log.custom_minimum_size = Vector2(260, 76)
	chat_log.scroll_following = true
	box.add_child(chat_log)
	var row := HBoxContainer.new()
	box.add_child(row)
	chat_entry = LineEdit.new()
	chat_entry.placeholder_text = "Mesaj yaz..."
	chat_entry.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	chat_entry.text_submitted.connect(_on_chat_submitted)
	row.add_child(chat_entry)
	var send_button := Button.new()
	send_button.text = "Göndər"
	send_button.pressed.connect(func(): _on_chat_submitted(chat_entry.text))
	row.add_child(send_button)

func _on_login_pressed() -> void:
	Network.login(auth_user.text, auth_pass.text)
	auth_status.text = "Giriş yoxlanılır..."

func _on_register_pressed() -> void:
	Network.register_account(auth_user.text, auth_pass.text)
	auth_status.text = "Qeydiyyat yaradılır..."

func _on_auth_result(success: bool, message: String, _username: String) -> void:
	if is_instance_valid(auth_status):
		auth_status.text = message
		if success:
			auth_status.add_theme_color_override("font_color", Color("#7fe0a0"))

func _on_connection_changed(connected: bool, online: int) -> void:
	if is_instance_valid(hud_label):
		hud_label.text = ("Onlayn: " + str(online)) if connected else "Serverə qoşulma gözlənilir..."

func _on_chat_submitted(message: String) -> void:
	if message.strip_edges().is_empty():
		return
	Network.send_chat(message)
	chat_entry.clear()

func _on_chat_received(sender: String, message: String) -> void:
	if is_instance_valid(chat_log):
		chat_log.append_text("[b]" + sender + ":[/b] " + message.c_escape() + "\\n")

func _process(delta: float) -> void:
	if player != null and is_instance_valid(camera):
		var focus := current_vehicle.global_position if is_instance_valid(current_vehicle) else player.global_position
		var target := focus + Vector3(0, 6.0, 11.0)
		camera.global_position = camera.global_position.lerp(target, min(1.0, delta * 5.0))
		camera.look_at(focus + Vector3(0, 1.0, 0), Vector3.UP)
	if is_instance_valid(current_vehicle):
		_drive_vehicle(delta)
	else:
		_update_player_animation()
	if player == null or Network.token.is_empty():
		return
	position_send_timer += delta
	if position_send_timer >= 0.15:
		position_send_timer = 0.0
		var sync_position := current_vehicle.global_position if is_instance_valid(current_vehicle) else player.global_position
		Network.send_position(sync_position)


# GTA V Mobile istiqamətli əlavə şəhər detalları — mobil üçün yüngül mesh sayı.
func _detail_box(parent: Node3D, pos: Vector3, size: Vector3, color: Color) -> MeshInstance3D:
	var node := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = size
	node.mesh = mesh
	node.position = pos
	var mat := StandardMaterial3D.new()
	mat.albedo_color = color
	mat.roughness = 0.72
	node.material_override = mat
	parent.add_child(node)
	return node

func _detail_block(pos: Vector3, width: float, depth: float, floors: int, facade: Color) -> void:
	var root := Node3D.new()
	root.position = pos
	add_child(root)
	var height := float(floors) * 3.2
	_detail_box(root, Vector3(0, height * 0.5, 0), Vector3(width, height, depth), facade)
	_detail_box(root, Vector3(0, height + 0.35, 0), Vector3(width + 0.5, 0.7, depth + 0.5), facade.darkened(0.3))
	for floor in range(floors):
		var y := 1.9 + float(floor) * 3.2
		_detail_box(root, Vector3(0, y - 1.55, -depth * 0.5 - 0.06), Vector3(width + 0.1, 0.14, 0.16), facade.darkened(0.22))
		var columns := maxi(3, int(width / 3.2))
		for column in range(columns):
			var x := -width * 0.5 + (float(column) + 0.5) * width / float(columns)
			var window_color := Color("#173c50") if (column + floor) % 4 != 0 else Color("#d79b4d")
			_detail_box(root, Vector3(x, y, -depth * 0.5 - 0.13), Vector3(1.45, 1.72, 0.12), Color("#17252d"))
			_detail_box(root, Vector3(x, y, -depth * 0.5 - 0.21), Vector3(1.2, 1.48, 0.06), window_color)
			if column % 2 == 0:
				_detail_box(root, Vector3(x, y - 0.94, -depth * 0.5 - 0.72), Vector3(1.65, 0.12, 1.05), facade.darkened(0.12))
				_detail_box(root, Vector3(x, y - 0.48, -depth * 0.5 - 1.25), Vector3(1.65, 0.08, 0.08), Color("#29383d"))
	_detail_box(root, Vector3(0, 1.35, -depth * 0.5 - 0.18), Vector3(width * 0.72, 2.35, 0.12), Color("#1d5268"))
	_detail_box(root, Vector3(0, 2.85, -depth * 0.5 - 0.55), Vector3(width * 0.78, 0.2, 0.95), facade.darkened(0.25))

func _build_gta_mobile_district() -> void:
	# Yanacaqdoldurma məntəqəsi.
	_add_box(Vector3(34, 0.18, 58), Vector3(20, 0.36, 13), Color("#6d7778"))
	_add_box(Vector3(34, 3.2, 52), Vector3(18, 0.35, 7), Color("#e4e6df"))
	_add_box(Vector3(34, 3.0, 52), Vector3(18.2, 0.16, 7.2), Color("#d84c3f"))
	for pump_x in [29.0, 34.0, 39.0]:
		_add_box(Vector3(pump_x, 1.0, 57), Vector3(1.2, 2.0, 1.0), Color("#e9ece9"))
		_add_box(Vector3(pump_x, 1.65, 56.45), Vector3(0.72, 0.42, 0.08), Color("#253f50"))
	# Yan küçələr və səki zolaqları.
	_add_box(Vector3(0, 0.025, 42), Vector3(CITY_SIZE, 0.05, 14), Color("#303538"))
	_add_box(Vector3(0, 0.065, 42), Vector3(CITY_SIZE, 0.04, 0.22), Color("#e8d9aa"))
	_add_box(Vector3(0, 0.13, 33.8), Vector3(CITY_SIZE, 0.24, 2.2), Color("#aaa79d"))
	_add_box(Vector3(0, 0.13, 50.2), Vector3(CITY_SIZE, 0.24, 2.2), Color("#aaa79d"))
	for index in range(-8, 9):
		_add_box(Vector3(float(index) * 7.0, 0.11, 42), Vector3(3.2, 0.035, 0.14), Color("#ded9c8"))
	# Daha müxtəlif Bakı yaşayış binaları.
	_detail_block(Vector3(-58, 0, -62), 22, 18, 6, Color("#c8b99e"))
	_detail_block(Vector3(-84, 0, -24), 18, 20, 5, Color("#aeb9b5"))
	_detail_block(Vector3(58, 0, -64), 24, 19, 7, Color("#b8c5cb"))
	_detail_block(Vector3(84, 0, -22), 19, 18, 5, Color("#d2c3a8"))
	_detail_block(Vector3(-58, 0, 70), 23, 20, 6, Color("#b9b2a5"))
	_detail_block(Vector3(58, 0, 70), 24, 20, 7, Color("#aebbc1"))
	# Yaşıllıq və küçə işıqları.
	for index in range(-4, 5):
		var x := float(index) * 20.0
		var trunk := _detail_box(self, Vector3(x, 1.6, 29.0), Vector3(0.45, 3.2, 0.45), Color("#59402c"))
		var crown := MeshInstance3D.new()
		var sphere := SphereMesh.new()
		sphere.radius = 1.8
		sphere.height = 3.6
		crown.mesh = sphere
		crown.position = Vector3(x, 4.0, 29.0)
		var leaves := StandardMaterial3D.new()
		leaves.albedo_color = Color("#285b3d")
		crown.material_override = leaves
		add_child(crown)
		_detail_box(self, Vector3(x + 2.8, 3.0, 31.0), Vector3(0.16, 6.0, 0.16), Color("#26343b"))
		_detail_box(self, Vector3(x + 3.2, 5.85, 31.0), Vector3(0.9, 0.12, 0.12), Color("#303c42"))
		_detail_box(self, Vector3(x + 3.55, 5.78, 31.0), Vector3(0.35, 0.2, 0.3), Color("#f2c77d"))


# İdxal edilmiş GLB avtomobilləri: Godot onları material və teksturaları ilə yükləyir.
func _load_vehicle_model(path: String, display_name: String, world_pos: Vector3, yaw_degrees: float, target_length: float = 5.0) -> CharacterBody3D:
	if not ResourceLoader.exists(path):
		push_warning("Avtomobil modeli tapılmadı: " + path)
		return null
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	var error := document.append_from_file(path, state)
	if error != OK:
		push_error("GLB yüklənmədi: " + path + " error=" + str(error))
		return null
	var model := document.generate_scene(state)
	if model == null:
		push_error("GLB səhnəsi yaradıla bilmədi: " + path)
		return null
	var vehicle := CharacterBody3D.new()
	vehicle.name = display_name
	vehicle.position = world_pos
	vehicle.rotation_degrees.y = yaw_degrees
	vehicle.add_child(model)
	var collision := CollisionShape3D.new()
	var shape := BoxShape3D.new()
	shape.size = Vector3(2.1, 1.45, 4.8)
	collision.shape = shape
	collision.position.y = 0.72
	vehicle.add_child(collision)
	vehicle.position.y = 0.0
	add_child(vehicle)
	var bounds := _get_mesh_bounds(model)
	if bounds.size.length() > 0.001:
		var longest := maxf(bounds.size.x, maxf(bounds.size.y, bounds.size.z))
		if longest > 0.001:
			var scale_value := target_length / longest
			model.scale = Vector3.ONE * scale_value
			model.position = -bounds.get_center() * scale_value
			model.position.y += (bounds.size.y * scale_value) * 0.5
	nearby_vehicles.append(vehicle)
	vehicle_fuel[vehicle.get_instance_id()] = 100.0
	return vehicle

func _get_mesh_bounds(node: Node) -> AABB:
	var combined := AABB()
	var has_bounds := false
	if node is MeshInstance3D and node.mesh != null:
		var current := (node as MeshInstance3D).get_aabb()
		var transform := (node as MeshInstance3D).transform
		current = transform * current
		combined = current
		has_bounds = true
	for child in node.get_children():
		if child is Node3D:
			var child_bounds := _get_mesh_bounds(child)
			if child_bounds.size.length() > 0.001:
				var transformed := (child as Node3D).transform * child_bounds
				if has_bounds:
					combined = combined.merge(transformed)
				else:
					combined = transformed
					has_bounds = true
	return combined if has_bounds else AABB()

func _spawn_imported_vehicles() -> void:
	# Maşınlar yol kənarında dayanacaq yerlərində nümayiş olunur.
	_load_vehicle_model("res://assets/vehicles/realistic-modern-car.glb", "ModernCar", Vector3(-7.0, 0.15, 19.0), 90.0, 5.2)
	_load_vehicle_model("res://assets/vehicles/1980s-wedge-sports-car.glb", "WedgeSportsCar", Vector3(7.0, 0.15, 19.0), -90.0, 5.0)


func _toggle_vehicle() -> void:
	if is_instance_valid(current_vehicle):
		_exit_vehicle()
		return
	var nearest: CharacterBody3D = null
	if selected_vehicle_index >= 0 and selected_vehicle_index < nearby_vehicles.size():
		var selected: CharacterBody3D = nearby_vehicles[selected_vehicle_index]
		if is_instance_valid(selected) and player.global_position.distance_to(selected.global_position) <= 8.0:
			nearest = selected
	if nearest == null:
		var nearest_distance := 9.0
		for vehicle in nearby_vehicles:
			if not is_instance_valid(vehicle):
				continue
			var distance := player.global_position.distance_to(vehicle.global_position)
			if distance < nearest_distance:
				nearest_distance = distance
				nearest = vehicle
	if nearest == null:
		if is_instance_valid(hud_label):
			hud_label.text = "Maşına minmək üçün avtomobilə yaxınlaş."
		return
	current_vehicle = nearest
	vehicle_speed = 0.0
	player.visible = false
	player.set_physics_process(false)
	if is_instance_valid(vehicle_button):
		vehicle_button.text = "Düş"
	_update_vehicle_hud()
	if is_instance_valid(hud_label):
		hud_label.text = "Sürüş: ▲ qaz  ▼ əyləc  ◀ ▶ dön"

func _exit_vehicle() -> void:
	if not is_instance_valid(current_vehicle):
		return
	player.global_position = current_vehicle.global_position + current_vehicle.global_transform.basis.x * 2.5 + Vector3.UP
	player.visible = true
	player.set_physics_process(true)
	current_vehicle.velocity = Vector3.ZERO
	current_vehicle = null
	vehicle_speed = 0.0
	if is_instance_valid(vehicle_button):
		vehicle_button.text = "Min / Düş"
	_update_vehicle_hud()
	if is_instance_valid(hud_label):
		hud_label.text = "Avtomobildən düşdün."

func _drive_vehicle(delta: float) -> void:
	var keyboard := Vector2(Input.get_action_strength("move_right") - Input.get_action_strength("move_left"), Input.get_action_strength("move_back") - Input.get_action_strength("move_forward"))
	var input_vector := keyboard if keyboard.length() > 0.05 else move_input
	var throttle := -input_vector.y
	var steering := input_vector.x
	var fuel := float(vehicle_fuel.get(current_vehicle.get_instance_id(), 100.0))
	if fuel <= 0.0:
		throttle = minf(throttle, 0.0)
	if absf(throttle) > 0.05:
		var target_speed := throttle * (26.0 if throttle > 0.0 else 10.0)
		vehicle_speed = move_toward(vehicle_speed, target_speed, (10.0 if throttle > 0.0 else 17.0) * delta)
	else:
		vehicle_speed = move_toward(vehicle_speed, 0.0, 3.2 * delta)
	var steering_strength := clampf(absf(vehicle_speed) / 8.0, 0.12, 1.0)
	if absf(vehicle_speed) > 0.35:
		current_vehicle.rotation.y -= steering * signf(vehicle_speed) * 1.25 * steering_strength * delta
	var forward := -current_vehicle.global_transform.basis.z
	current_vehicle.velocity.x = move_toward(current_vehicle.velocity.x, forward.x * vehicle_speed, 24.0 * delta)
	current_vehicle.velocity.z = move_toward(current_vehicle.velocity.z, forward.z * vehicle_speed, 24.0 * delta)
	current_vehicle.velocity.y = -2.0
	current_vehicle.move_and_slide()
	if absf(vehicle_speed) > 0.5:
		fuel = maxf(0.0, fuel - (0.018 + absf(vehicle_speed) * 0.0012) * delta)
		vehicle_fuel[current_vehicle.get_instance_id()] = fuel
	_update_vehicle_hud()

func _update_vehicle_hud() -> void:
	if not is_instance_valid(vehicle_info):
		return
	if is_instance_valid(current_vehicle):
		var fuel := float(vehicle_fuel.get(current_vehicle.get_instance_id(), 100.0))
		vehicle_info.text = "SÜRƏT  %03d km/saat\nYANACAQ  %d%%" % [int(absf(vehicle_speed) * 3.6), int(fuel)]
	else:
		vehicle_info.text = "AVTOMOBİL: piyada"
	if is_instance_valid(refuel_button):
		refuel_button.disabled = not is_instance_valid(current_vehicle) or current_vehicle.global_position.distance_to(Vector3(34, 0, 58)) > 14.0

func _cycle_vehicle() -> void:
	if nearby_vehicles.is_empty():
		return
	selected_vehicle_index = (selected_vehicle_index + 1) % nearby_vehicles.size()
	var selected: CharacterBody3D = nearby_vehicles[selected_vehicle_index]
	if is_instance_valid(vehicle_select_button):
		vehicle_select_button.text = "Seç: " + ("Modern" if selected.name == "ModernCar" else "Wedge")
	if is_instance_valid(hud_label):
		hud_label.text = "Seçilən avtomobil: " + selected.name + ". Ona yaxınlaş və Min düyməsinə bas."
func _refuel_vehicle() -> void:
	if not is_instance_valid(current_vehicle):
		return
	if current_vehicle.global_position.distance_to(Vector3(34, 0, 58)) > 14.0:
		if is_instance_valid(hud_label):
			hud_label.text = "Yanacaq doldurmaq üçün yanacaqdoldurma məntəqəsinə get."
		return
	vehicle_fuel[current_vehicle.get_instance_id()] = 100.0
	_update_vehicle_hud()
	if is_instance_valid(hud_label):
		hud_label.text = "Yanacaq çəni dolduruldu."
