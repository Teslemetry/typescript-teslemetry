import { test } from "node:test";
import assert from "node:assert/strict";
import { Characteristic, Service } from "hap-nodejs";
import { DoorService } from "../src/vehicle-services/door.js";
import { createFakeAccessory, createFakePlatform, restoreAccessory } from "./fakePlatform.js";
import { createFakeVehicle } from "./fakeVehicle.js";

const ALL_DOORS = [
	"door-driver-front",
	"door-PassengerFront",
	"door-DriverRear",
	"door-PassengerRear",
	"door-TrunkFront",
	"door-TrunkRear",
];

function setup(canActuateTrunks = true, accessory = createFakeAccessory("Test Vehicle")) {
	const { platform, logs } = createFakePlatform();
	const { vehicle, sse } = createFakeVehicle({
		metadata: { config: { can_actuate_trunks: canActuateTrunks } } as never,
	});
	const doorService = new DoorService(platform as never, accessory, vehicle);

	const doorState = (subtype: string) => accessory.getServiceById(Service.ContactSensor, subtype)!;
	const faulted = () =>
		ALL_DOORS.filter(
			(subtype) =>
				doorState(subtype).getCharacteristic(Characteristic.StatusFault).value ===
				Characteristic.StatusFault.GENERAL_FAULT,
		);
	return { accessory, logs, sse, doorState, doorService, faulted };
}

test("creates a contact sensor for each of the six doors/trunks when the vehicle can actuate trunks", () => {
	const { accessory } = setup(true);
	const contactSensors = accessory.services.filter((s) => s.UUID === Service.ContactSensor.UUID);
	assert.equal(contactSensors.length, 6);
});

test("omits the frunk/trunk contact sensors on vehicles without powered trunk actuation", () => {
	const { accessory } = setup(false);
	const contactSensors = accessory.services.filter((s) => s.UUID === Service.ContactSensor.UUID);
	assert.equal(contactSensors.length, 4);
	assert.equal(accessory.getServiceById(Service.ContactSensor, "door-TrunkFront"), undefined);
	assert.equal(accessory.getServiceById(Service.ContactSensor, "door-TrunkRear"), undefined);
});

test("DoorState signal opens/closes the matching contact sensors from a partial payload", () => {
	const { doorState, sse } = setup();
	sse.emitSignal("DoorState", { DriverFront: true, TrunkRear: false });

	assert.equal(
		doorState("door-driver-front").getCharacteristic(Characteristic.ContactSensorState).value,
		Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
	);
	assert.equal(
		doorState("door-TrunkRear").getCharacteristic(Characteristic.ContactSensorState).value,
		Characteristic.ContactSensorState.CONTACT_DETECTED,
	);
});

test("doors absent from the payload are left at their last known state", () => {
	const { doorState, sse } = setup();
	sse.emitSignal("DoorState", { PassengerFront: true });
	sse.emitSignal("DoorState", { DriverFront: true });

	assert.equal(
		doorState("door-PassengerFront").getCharacteristic(Characteristic.ContactSensorState).value,
		Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
	);
});

test("a non-object DoorState payload (missing/malformed data) is ignored without throwing", () => {
	const { sse } = setup();
	assert.doesNotThrow(() => sse.emitSignal("DoorState", null));
	assert.doesNotThrow(() => sse.emitSignal("DoorState", "unexpected"));
});

test("a fresh DoorState reading clears a fault left by a prior terminal stream failure", () => {
	const { doorState, sse, doorService } = setup();
	doorService.setStreamFault(true);
	assert.equal(
		doorState("door-driver-front").getCharacteristic(Characteristic.StatusFault).value,
		Characteristic.StatusFault.GENERAL_FAULT,
	);

	sse.emitSignal("DoorState", { DriverFront: true });

	assert.equal(
		doorState("door-driver-front").getCharacteristic(Characteristic.StatusFault).value,
		Characteristic.StatusFault.NO_FAULT,
	);
	// A door absent from this payload has received no fresh reading yet - its fault must stand.
	assert.equal(
		doorState("door-PassengerFront").getCharacteristic(Characteristic.StatusFault).value,
		Characteristic.StatusFault.GENERAL_FAULT,
	);
});

// Intent of the tests below: HomeKit never shows a door state the vehicle has not reported.

test("every door of a new accessory shows a fault until the vehicle reports it", () => {
	const { faulted, sse } = setup();
	assert.deepEqual(faulted(), ALL_DOORS);

	sse.emitSignal("DoorState", {
		DriverFront: false,
		DriverRear: false,
		PassengerFront: false,
		PassengerRear: false,
		TrunkFront: false,
		TrunkRear: false,
	});
	assert.deepEqual(faulted(), []);
});

test("a partial door report clears the fault only for the doors it names", () => {
	const { faulted, sse } = setup();
	sse.emitSignal("DoorState", { PassengerFront: true, TrunkRear: false });
	assert.deepEqual(faulted(), [
		"door-driver-front",
		"door-DriverRear",
		"door-PassengerRear",
		"door-TrunkFront",
	]);
});

test("a restored accessory keeps each door's last state but shows a fault until this run's first report", () => {
	const before = setup();
	before.sse.emitSignal("DoorState", {
		DriverFront: false,
		DriverRear: false,
		PassengerFront: true,
		PassengerRear: false,
		TrunkFront: false,
		TrunkRear: false,
	});

	const { doorState, faulted, sse } = setup(true, restoreAccessory(before.accessory));
	assert.deepEqual(faulted(), ALL_DOORS);
	assert.equal(
		doorState("door-PassengerFront").getCharacteristic(Characteristic.ContactSensorState).value,
		Characteristic.ContactSensorState.CONTACT_NOT_DETECTED,
	);

	sse.emitSignal("DoorState", { PassengerFront: false });
	assert.equal(faulted().includes("door-PassengerFront"), false);
	assert.equal(
		doorState("door-PassengerFront").getCharacteristic(Characteristic.ContactSensorState).value,
		Characteristic.ContactSensorState.CONTACT_DETECTED,
	);
});

test("a door report logs no error (regression: each one logged a TypeError)", () => {
	const { logs, sse } = setup();
	sse.emitSignal("DoorState", { DriverFront: true });
	assert.deepEqual(logs.filter((entry) => entry.level === "error"), []);
});
