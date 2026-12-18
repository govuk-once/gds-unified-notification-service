/* eslint-disable vitest/no-standalone-expect */
import { Given, Then, When } from '@cucumber/cucumber';
import { expect } from 'vitest';
import CustomWorld from '@test/e2e/support/world';

Given('I am authenticated to the portal as a SUPER_ADMIN', function (this: CustomWorld) {
  this.api = this.portalAPI;
});

Given('I am not authenticated to the portal', function (this: CustomWorld) {
  this.api = this.portalAPIWithoutToken;
});

Given('I am authenticated to the portal as a user with no roles', function (this: CustomWorld) {
  this.api = this.portalAPIAsNoroles;
});

Given('I am authenticated to the portal as an inactive user', function (this: CustomWorld) {
  this.api = this.portalAPIAsInactive;
});

When('I request the portal status', async function (this: CustomWorld) {
  this.path = '/api/v1/status';
  this.expectedStatusCode = 200;
  await this.sendRequest('GET');
});

When('I request my portal profile', async function (this: CustomWorld) {
  this.path = '/api/v1/me';
  this.expectedStatusCode = 200;
  await this.sendRequest('GET');
});

Then('the response should contain my user details', function (this: CustomWorld) {
  this.assertions.push((body) => {
    const result = (body as { Result: { userId: string; email: string } }).Result;
    expect(result.userId).toBeTruthy();
    expect(result.email).toBeTruthy();
  });
});
