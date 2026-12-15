/**
 * Settings & IAM GraphQL operations (`API_CONTACT_SPECIFICATION.md` §6.4).
 */

import { DEPARTMENT_BRIEF, USER_BRIEF, USER_REF } from "./common";

export const USERS_QUERY = /* GraphQL */ `
  query Users($filter: UserFilter, $offset: Int, $limit: Int) {
    users(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        ${USER_REF}
      }
      pageInfo {
        offset
        limit
        totalCount
        hasNextPage
      }
    }
  }
`;

export const ROLES_QUERY = /* GraphQL */ `
  query Roles {
    roles {
      id
      code
      name
      description
      isSystem
      dataScope
      memberCount
      permissions {
        id
        code
        moduleCode
        description
      }
    }
  }
`;

export const USER_PERMISSIONS_QUERY = /* GraphQL */ `
  query UserPermissions($userId: ID!) {
    userPermissions(userId: $userId) {
      userId
      roleCodes
      roleGrants
      departmentGrants
      grants
      denies
      effective
    }
  }
`;

export const RBAC_DEPARTMENTS_QUERY = /* GraphQL */ `
  query RbacDepartments {
    rbacDepartments {
      id
      code
      name
      departmentType
      memberCount
      grantedCount
    }
  }
`;

export const RBAC_PEOPLE_QUERY = /* GraphQL */ `
  query RbacPeople($filter: UserFilter, $offset: Int, $limit: Int) {
    rbacPeople(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        id
        userCode
        fullName
        department {
          ${DEPARTMENT_BRIEF}
        }
        roleCodes
        overrideCount
      }
      pageInfo {
        offset
        limit
        totalCount
        hasNextPage
      }
    }
  }
`;

export const DEPARTMENT_PERMISSIONS_QUERY = /* GraphQL */ `
  query DepartmentPermissions($departmentId: ID!) {
    departmentPermissions(departmentId: $departmentId) {
      departmentId
      codes
      memberCount
    }
  }
`;

export const PERMISSIONS_QUERY = /* GraphQL */ `
  query Permissions {
    permissions {
      id
      code
      moduleCode
      description
    }
  }
`;

export const SYSTEM_AUDIT_LOGS_QUERY = /* GraphQL */ `
  query SystemAuditLogs($filter: AuditLogFilter, $offset: Int, $limit: Int) {
    systemAuditLogs(filter: $filter, offset: $offset, limit: $limit) {
      nodes {
        id
        action
        resourceType
        resourceId
        oldData
        newData
        ipAddress
        userAgent
        createdAt
        user {
          ${USER_BRIEF}
        }
      }
      pageInfo {
        offset
        limit
        totalCount
        hasNextPage
      }
    }
  }
`;

export const TELEGRAM_WEBHOOK_QUERY = /* GraphQL */ `
  query TelegramWebhookConfig {
    telegramWebhookConfig {
      botToken
      alertGroupChatId
      webhookUrl
      isEnabled
    }
  }
`;

export const TELEGRAM_BOT_SETTINGS_QUERY = /* GraphQL */ `
  query TelegramBotSettings {
    telegramBotSettings {
      isEnabled
      botToken
      botTokenSet
      aiBaseUrl
      aiApiKey
      aiApiKeySet
      aiDefaultModel
      pushAlertsEnabled
      aiBotToken
      aiBotTokenSet
      aiBotEnabled
    }
  }
`;

export const TELEGRAM_LINKS_QUERY = /* GraphQL */ `
  query TelegramLinks {
    telegramLinks {
      id
      telegramUserId
      telegramChatId
      telegramUsername
      isActive
      lastSeenAt
      createdAt
      userId
      userCode
      fullName
    }
  }
`;

export const TELEGRAM_AI_MODELS_QUERY = /* GraphQL */ `
  query TelegramAiModels {
    telegramAiModels {
      modelId
      displayName
      fetchedAt
    }
  }
`;

/* ──────────────────────────── Mutations ─────────────────────────── */

export const CREATE_USER_MUTATION = /* GraphQL */ `
  mutation CreateUser($input: CreateUserInput!) {
    createUser(input: $input) {
      ${USER_REF}
    }
  }
`;

export const UPDATE_USER_MUTATION = /* GraphQL */ `
  mutation UpdateUser($input: UpdateUserInput!) {
    updateUser(input: $input) {
      ${USER_REF}
    }
  }
`;

export const RESET_USER_PASSWORD_MUTATION = /* GraphQL */ `
  mutation ResetUserPassword($userId: ID!, $newPassword: String!) {
    resetUserPassword(userId: $userId, newPassword: $newPassword)
  }
`;

export const DEACTIVATE_USER_MUTATION = /* GraphQL */ `
  mutation DeactivateUser($userId: ID!) {
    deactivateUser(userId: $userId) {
      ${USER_REF}
    }
  }
`;

export const CREATE_DEPARTMENT_MUTATION = /* GraphQL */ `
  mutation CreateDepartment($input: CreateDepartmentInput!) {
    createDepartment(input: $input) {
      id
      code
      name
      departmentType
      isActive
      parent {
        ${DEPARTMENT_BRIEF}
      }
    }
  }
`;

export const UPDATE_DEPARTMENT_MUTATION = /* GraphQL */ `
  mutation UpdateDepartment($input: UpdateDepartmentInput!) {
    updateDepartment(input: $input) {
      id
      code
      name
      departmentType
      isActive
      parent {
        ${DEPARTMENT_BRIEF}
      }
    }
  }
`;

export const UPDATE_ROLE_PERMISSIONS_MUTATION = /* GraphQL */ `
  mutation UpdateRolePermissions($input: UpdateRolePermissionsInput!) {
    updateRolePermissions(input: $input) {
      id
      code
      name
      permissions {
        id
        code
        moduleCode
        description
      }
    }
  }
`;

export const CREATE_ROLE_MUTATION = /* GraphQL */ `
  mutation CreateRole($input: CreateRoleInput!) {
    createRole(input: $input) {
      id
      code
      name
      description
      isSystem
      dataScope
      memberCount
      permissions {
        id
        code
        moduleCode
        description
      }
    }
  }
`;

export const UPDATE_ROLE_MUTATION = /* GraphQL */ `
  mutation UpdateRole($input: UpdateRoleInput!) {
    updateRole(input: $input) {
      id
      code
      name
      description
      isSystem
      dataScope
      memberCount
      permissions {
        id
        code
        moduleCode
        description
      }
    }
  }
`;

export const DELETE_ROLE_MUTATION = /* GraphQL */ `
  mutation DeleteRole($id: ID!) {
    deleteRole(id: $id)
  }
`;

export const UPDATE_USER_PERMISSIONS_MUTATION = /* GraphQL */ `
  mutation UpdateUserPermissions($input: UpdateUserPermissionsInput!) {
    updateUserPermissions(input: $input) {
      userId
      roleCodes
      roleGrants
      departmentGrants
      grants
      denies
      effective
    }
  }
`;

export const UPDATE_DEPARTMENT_PERMISSIONS_MUTATION = /* GraphQL */ `
  mutation UpdateDepartmentPermissions(
    $input: UpdateDepartmentPermissionsInput!
  ) {
    updateDepartmentPermissions(input: $input) {
      departmentId
      codes
      memberCount
    }
  }
`;

export const UPDATE_TELEGRAM_WEBHOOK_MUTATION = /* GraphQL */ `
  mutation UpdateTelegramWebhookConfig(
    $input: UpdateTelegramWebhookConfigInput!
  ) {
    updateTelegramWebhookConfig(input: $input) {
      botToken
      alertGroupChatId
      webhookUrl
      isEnabled
    }
  }
`;

export const SAVE_TELEGRAM_BOT_SETTINGS_MUTATION = /* GraphQL */ `
  mutation SaveTelegramBotSettings(
    $input: SaveTelegramBotSettingsInput!
  ) {
    saveTelegramBotSettings(input: $input) {
      isEnabled
      botToken
      botTokenSet
      aiBaseUrl
      aiApiKey
      aiApiKeySet
      aiDefaultModel
      pushAlertsEnabled
      aiBotToken
      aiBotTokenSet
      aiBotEnabled
    }
  }
`;

export const REFRESH_TELEGRAM_AI_MODELS_MUTATION = /* GraphQL */ `
  mutation RefreshTelegramAiModels {
    refreshTelegramAiModels {
      modelId
      displayName
      fetchedAt
    }
  }
`;

export const TELEGRAM_LINK_CODE_QUERY = /* GraphQL */ `
  query TelegramLinkCode {
    telegramLinkCode {
      code
      expiresAt
    }
  }
`;

export const REVOKE_TELEGRAM_LINK_MUTATION = /* GraphQL */ `
  mutation RevokeTelegramLink($linkId: ID!) {
    revokeTelegramLink(linkId: $linkId)
  }
`;
