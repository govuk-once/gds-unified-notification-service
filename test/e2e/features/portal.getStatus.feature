@Portal
Feature: Get Portal Status

  Scenario: Successfully gets portal status
    Given I am authenticated to the portal as a SUPER_ADMIN
    When I request the portal status
    Then it should succeed

  Scenario: Fails without authorisation token
    Given I am not authenticated to the portal
    When I request the portal status
    Then it should fail with an unauthorised error
