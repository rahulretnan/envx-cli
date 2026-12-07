import { z } from 'zod';

export const baseOptionsSchema = z.object({
  cwd: z.string().optional(),
  environment: z.string().optional(),
  passphrase: z.string().optional(),
  secret: z.string().optional(),
  interactive: z.boolean().optional(),
  generate: z.boolean().optional(),
  stage: z.string().optional(),
});

export const encryptSchema = z
  .object({
    environment: z.string().min(1, 'Environment is required'),
    passphrase: z.string().min(1, 'Passphrase is required'),
    cwd: z.string().optional(),
    secret: z.string().optional(),
    all: z.boolean().optional(),
    overwrite: z.boolean().optional(),
  })
  .refine(
    data => {
      // If all is true, environment should not be provided
      if (data.all && data.environment) {
        return false;
      }
      // If all is false/undefined, environment is required
      if (!data.all && !data.environment) {
        return false;
      }
      return true;
    },
    {
      message: 'Cannot use --all with --environment flag',
      path: ['all'],
    }
  );

export const decryptSchema = z
  .object({
    environment: z.string().min(1, 'Environment is required'),
    passphrase: z.string().min(1, 'Passphrase is required'),
    cwd: z.string().optional(),
    secret: z.string().optional(),
    all: z.boolean().optional(),
    overwrite: z.boolean().optional(),
  })
  .refine(
    data => {
      // If all is true, environment should not be provided
      if (data.all && data.environment) {
        return false;
      }
      // If all is false/undefined, environment is required
      if (!data.all && !data.environment) {
        return false;
      }
      return true;
    },
    {
      message: 'Cannot use --all with --environment flag',
      path: ['all'],
    }
  );

export const createSchema = z.object({
  environment: z.string().min(1, 'Environment is required'),
  template: z.string().optional(),
  cwd: z.string().optional(),
});

export const interactiveSchema = z.object({
  overwrite: z.boolean().optional(),
  cwd: z.string().optional(),
});

export const copySchema = z
  .object({
    environment: z.string().optional(),
    passphrase: z.string().optional(),
    secret: z.string().optional(),
    cwd: z.string().optional(),
    overwrite: z.boolean().optional(),
    all: z.boolean().optional(),
  })
  .refine(
    data => {
      // If all is true, environment is required
      if (data.all && !data.environment) {
        return false;
      }
      // If all is false/undefined, environment is still required
      if (!data.all && !data.environment) {
        return false;
      }
      return true;
    },
    {
      message: 'Environment is required, especially when using --all flag',
      path: ['environment'],
    }
  );

export const stageSecretSchema = z.object({
  stage: z.string().min(1, 'Stage is required'),
  secret: z.string().min(1, 'Secret is required'),
  variableName: z.string().min(1, 'Variable name is required'),
});

export const envrcConfigSchema = z.record(z.string(), z.string());

export const registeredFileSchema = z.object({
  path: z
    .string()
    .min(1, 'Path is required')
    .refine(p => !/^([A-Za-z]:|[\\/])/.test(p), {
      message: 'Path must be relative to the project root',
    })
    .refine(p => !p.toLowerCase().endsWith('.gpg'), {
      message: 'Register the plaintext path, not the .gpg file',
    })
    .refine(p => !p.split(/[\\/]/).includes('..'), {
      message: 'Path must not escape the project root',
    }),
  stage: z
    .string()
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid stage name')
    .optional(),
});

export const envxrcFileConfigSchema = z.object({
  ignore: z.array(z.string()).optional(),
  environments: z.array(z.string()).optional(),
  excludeDirs: z.array(z.string()).optional(),
  files: z.array(registeredFileSchema).optional(),
});

export const fileOperationSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  filePath: z.string().optional(),
  error: z.instanceof(Error).optional(),
});

export const commandResultSchema = z.object({
  success: z.boolean(),
  message: z.string(),
  data: z.any().optional(),
  errors: z.array(z.string()).optional(),
});

export type EncryptSchemaType = z.infer<typeof encryptSchema>;
export type DecryptSchemaType = z.infer<typeof decryptSchema>;
export type CreateSchemaType = z.infer<typeof createSchema>;
export type InteractiveSchemaType = z.infer<typeof interactiveSchema>;
export type CopySchemaType = z.infer<typeof copySchema>;
export type StageSecretSchemaType = z.infer<typeof stageSecretSchema>;
export type EnvrcConfigSchemaType = z.infer<typeof envrcConfigSchema>;
export type EnvxrcFileConfigSchemaType = z.infer<typeof envxrcFileConfigSchema>;
export type FileOperationSchemaType = z.infer<typeof fileOperationSchema>;
export type CommandResultSchemaType = z.infer<typeof commandResultSchema>;

// Common validation functions
export const validateSchema = <T>(schema: z.ZodSchema<T>, data: unknown): T => {
  try {
    return schema.parse(data);
  } catch (error) {
    if (error instanceof z.ZodError) {
      const errorMessages = error.issues.map(
        (err: any) => `${err.path.join('.')}: ${err.message}`
      );
      throw new Error(`Validation failed:\n${errorMessages.join('\n')}`);
    }
    throw error;
  }
};

export const validateOptions = (data: unknown) =>
  validateSchema(baseOptionsSchema, data);
export const validateEncryptOptions = (data: unknown) => {
  // Handle --all flag by making environment optional when all is true
  const processedData = data as any;
  if (processedData?.all) {
    const schemaForAll = z
      .object({
        passphrase: z.string().min(1, 'Passphrase is required'),
        cwd: z.string().optional(),
        secret: z.string().optional(),
        all: z.boolean().optional(),
        overwrite: z.boolean().optional(),
        environment: z.string().optional(),
      })
      .refine(data => !data.environment, {
        message: 'Cannot use --all with --environment flag',
        path: ['environment'],
      });
    return validateSchema(schemaForAll, data);
  }
  return validateSchema(encryptSchema, data);
};

export const validateDecryptOptions = (data: unknown) => {
  // Handle --all flag by making environment optional when all is true
  const processedData = data as any;
  if (processedData?.all) {
    const schemaForAll = z
      .object({
        passphrase: z.string().min(1, 'Passphrase is required'),
        cwd: z.string().optional(),
        secret: z.string().optional(),
        all: z.boolean().optional(),
        overwrite: z.boolean().optional(),
        environment: z.string().optional(),
      })
      .refine(data => !data.environment, {
        message: 'Cannot use --all with --environment flag',
        path: ['environment'],
      });
    return validateSchema(schemaForAll, data);
  }
  return validateSchema(decryptSchema, data);
};
export const validateCreateOptions = (data: unknown) =>
  validateSchema(createSchema, data);
export const validateInteractiveOptions = (data: unknown) =>
  validateSchema(interactiveSchema, data);
export const validateCopyOptions = (data: unknown) => {
  // For copy command, --all requires environment to be specified
  const processedData = data as any;
  if (processedData?.all && !processedData?.environment) {
    throw new Error(
      'The --all flag requires an environment to be specified with -e/--environment'
    );
  }
  return validateSchema(copySchema, data);
};

export const runSchema = z.object({
  environment: z.string().optional(),
  envFile: z.array(z.string()).optional(),
  env: z.array(z.string()).optional(),
  passphrase: z.string().optional(),
  cwd: z.string().optional(),
  overload: z.boolean().optional(),
  dryRun: z.boolean().optional(),
});

export type RunSchemaType = z.infer<typeof runSchema>;

export const validateRunOptions = (data: unknown) =>
  validateSchema(runSchema, data);

export const SYNC_SIDES = ['plain', 'encrypted'] as const;

export const secretOptionsSchema = z.object({
  name: z
    .string()
    .regex(
      /^[A-Za-z_][A-Za-z0-9_]*$/,
      'Variable name must start with a letter or underscore and contain only letters, digits, and underscores'
    )
    .optional(),
  environment: z
    .string()
    .regex(
      /^[a-zA-Z0-9_-]+$/,
      'Environment name can only contain letters, numbers, hyphens, and underscores'
    )
    .optional(),
  passphrase: z.string().optional(),
  cwd: z.string().optional(),
  stdin: z.boolean().optional(),
  force: z.boolean().optional(),
  yes: z.boolean().optional(),
  syncFrom: z.enum(SYNC_SIDES).optional(),
  from: z.enum(SYNC_SIDES).optional(),
});

export type SecretOptionsSchemaType = z.infer<typeof secretOptionsSchema>;

export const validateSecretOptions = (data: unknown) =>
  validateSchema(secretOptionsSchema, data);

export const SKILL_AGENTS = ['agents', 'claude', 'cursor', 'codex'] as const;

export const skillOptionsSchema = z.object({
  cwd: z.string().optional(),
  agent: z.array(z.enum(SKILL_AGENTS)).optional(),
  force: z.boolean().optional(),
});

export function validateSkillOptions(
  options: unknown
): z.infer<typeof skillOptionsSchema> {
  const result = skillOptionsSchema.safeParse(options);
  if (!result.success) {
    const issues = result.error.issues
      .map(i => `${i.path.join('.') || 'options'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid skill options — ${issues}`);
  }
  return result.data;
}
