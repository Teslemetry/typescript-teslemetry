// Intent: an unknown Sentry Mode never changes the HomeKit switch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Characteristic, Service } from "hap-nodejs";
import { SentryService } from "../src/vehicle-services/sentry.js";
import { createFakeAccessory, createFakePlatform, restoreAccessory } from "./fakePlatform.js";
import { createFakeVehicle } from "./fakeVehicle.js";

function setup(accessory = createFakeAccessory("Test Vehicle")) {
	const { platform } = createFakePlatform();
	const { vehicle, sse } = createFakeVehicle();
	new SentryService(platform, accessory, vehicle);
	const isOn = () =>
		accessory.getServiceById(Service.Switch, "sentry")!.getCharacteristic(Characteristic.On).value;
	return { accessory, isOn, sse };
}

test("a new accessory's Sentry switch stays off when the first report is unknown", () => {
	const { isOn, sse } = setup();
	sse.emitSignal("SentryMode", "SentryModeStateUnknown");
	assert.equal(isOn(), false);
});

test("an unknown Sentry Mode keeps the last known state, on or off", () => {
	const { isOn, sse } = setup();
	sse.emitSignal("SentryMode", "SentryModeStateArmed");
	sse.emitSignal("SentryMode", "SentryModeStateUnknown");
	assert.equal(isOn(), true);

	sse.emitSignal("SentryMode", "SentryModeStateOff");
	sse.emitSignal("SentryMode", "SentryModeStateUnknown");
	assert.equal(isOn(), false);
});

test("a restored accessory keeps its Sentry state through an unknown report", () => {
	const before = setup();
	before.sse.emitSignal("SentryMode", "SentryModeStateOff");

	const { isOn, sse } = setup(restoreAccessory(before.accessory));
	sse.emitSignal("SentryMode", "SentryModeStateUnknown");
	assert.equal(isOn(), false);
});
