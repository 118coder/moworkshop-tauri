use serde::{Deserialize, Serialize};
use std::fmt;

/// EchoForge 统一错误类型。带行号，方便前端精准标红。
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EfError {
    pub code: String,
    pub message: String,
    pub line: Option<usize>,
    pub hint: Option<String>,
}

impl EfError {
    pub fn new(code: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
            line: None,
            hint: None,
        }
    }
    pub fn at(mut self, line: usize) -> Self {
        self.line = Some(line);
        self
    }
    pub fn hint(mut self, hint: impl Into<String>) -> Self {
        self.hint = Some(hint.into());
        self
    }
}

impl fmt::Display for EfError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self.line {
            Some(l) => write!(f, "[{}] 第{}行: {}", self.code, l, self.message)?,
            None => write!(f, "[{}] {}", self.code, self.message)?,
        }
        if let Some(h) = &self.hint {
            write!(f, " (提示: {})", h)?;
        }
        Ok(())
    }
}

impl std::error::Error for EfError {}

pub type EfResult<T> = Result<T, EfError>;

/// 收集多条非致命问题（解析时尽量继续，让用户一次看到全部错误）
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct Diagnostics {
    pub errors: Vec<EfError>,
    pub warnings: Vec<EfError>,
}

impl Diagnostics {
    pub fn error(&mut self, e: EfError) {
        self.errors.push(e);
    }
    pub fn warn(&mut self, e: EfError) {
        self.warnings.push(e);
    }
    pub fn has_errors(&self) -> bool {
        !self.errors.is_empty()
    }
}
