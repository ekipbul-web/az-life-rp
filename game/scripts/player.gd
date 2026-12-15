extends CharacterBody3D

@export var move_speed: float = 6.0
@export var gravity: float = 18.0
var mobile_input := Vector2.ZERO

func set_mobile_input(value: Vector2) -> void:
	mobile_input = value

func _physics_process(delta: float) -> void:
	var keyboard := Vector2(
		Input.get_action_strength("move_right") - Input.get_action_strength("move_left"),
		Input.get_action_strength("move_back") - Input.get_action_strength("move_forward")
	)
	var input_vector := keyboard if keyboard.length() > 0.05 else mobile_input
	if input_vector.length() > 1.0:
		input_vector = input_vector.normalized()

	var direction := Vector3(input_vector.x, 0.0, input_vector.y)
	velocity.x = direction.x * move_speed
	velocity.z = direction.z * move_speed
	if not is_on_floor():
		velocity.y -= gravity * delta
	else:
		velocity.y = 0.0
	move_and_slide()
