@Portal
Feature: Get Current Portal User

  Scenario: Successfully gets current user profile
    Given I am authenticated to the portal as a SUPER_ADMIN
    When I request my portal profile
    Then it should succeed
    And the response should contain my user details

  Scenario: Fails for a user with no portal roles
    Given I am authenticated to the portal as a user with no roles
    When I request my portal profile
    Then it should fail with an authentication error

  Scenario: Fails for an inactive user
    Given I am authenticated to the portal as an inactive user
    When I request my portal profile
    Then it should fail with an authentication error

  Scenario: Fails without authorisation token
    Given I am not authenticated to the portal
    When I request my portal profile
    Then it should fail with an unauthorised error
